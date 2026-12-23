import { act, screen, waitFor } from "@testing-library/react";
import { render } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Link, MemoryRouter, Route, Routes, useOutletContext } from "react-router-dom";
import ConsoleShell, { initials, isConsolePath } from "./ConsoleShell";
import { saveProfile } from "./profileStore";
import { getToken, setToken, signOut } from "./session";
import { ME_KEY, MINE_KEY } from "./useConsole";
import { calendarApi } from "../../services/calendarApi";
import { ME, raw, Where } from "../../../tests/features/console/helpers";

jest.mock("../../services/calendarApi", () => ({
  calendarApi: { getMe: jest.fn(), searchCampaigns: jest.fn(), getCampaignHistory: jest.fn() },
}));

const Page = () => {
  const { me } = useOutletContext();
  return <p data-testid="page">{me?.name || "nobody"}</p>;
};

const open = (route = "/my") => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[route]}>
        <Routes>
          <Route path="/my" element={<ConsoleShell />}>
            <Route index element={<Page />} />
            <Route path="campaigns" element={<Page />} />
            <Route path="add" element={<Page />} />
            <Route path="changes/:id" element={<Page />} />
          </Route>
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
  return client;
};
const navLink = (key) => screen.getByRole("link", { name: key });

describe("ConsoleShell", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    window.localStorage.clear();
    // jsdom has no scrolling; the shell scrolls to the top on each page.
    window.scrollTo = jest.fn();
    calendarApi.searchCampaigns.mockResolvedValue({ Campaigns: [], totalCount: 0 });
    calendarApi.getCampaignHistory.mockResolvedValue({ History: [] });
  });

  it("makes initials from a name", () => {
    expect(initials("Helping hands trust")).toBe("HH");
    expect(initials("  partner ")).toBe("P");
    expect(initials("")).toBe("?");
    expect(initials(null)).toBe("?");
  });

  it("sends anyone not signed in to the sign-in page", () => {
    signOut();
    open();
    expect(screen.getByTestId("where")).toHaveTextContent("/sign-in");
  });

  it("starts adding a campaign without signing in", () => {
    signOut();
    open("/my/add");
    expect(screen.getByTestId("where")).toHaveTextContent(/^\/add$/);
  });

  it("frames the page with the partner's organisation and the navigation", async () => {
    setToken("tok");
    calendarApi.getMe.mockResolvedValue({ User: ME });
    open("/my/campaigns");
    expect(await screen.findByText("Helping Hands")).toBeInTheDocument();
    expect(screen.getByTestId("page")).toHaveTextContent("Amina Okafor");
    expect(screen.getByText("HH")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "SHCC_CS_PROFILE_OF" })).toHaveAttribute("href", "/my/profile");
    expect(screen.getByRole("link", { name: "SHCC_CS_LOGO_HOME" })).toHaveAttribute("href", "/my");
    expect(navLink("SHCC_CS_NAV_MY_CAMPAIGNS")).toHaveAttribute("aria-current", "page");
    expect(navLink("SHCC_CS_NAV_HOME")).not.toHaveAttribute("aria-current");
    // The prototype's shell has no Add button or sign-out in the frame: they are on the pages.
    expect(screen.queryByRole("link", { name: /SHCC_CS_ADD_CAMPAIGN/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /SHCC_CS_SIGN_OUT/ })).toBeNull();
  });

  it("keeps My Campaigns marked on Add Campaign and the Change Log", async () => {
    setToken("tok");
    calendarApi.getMe.mockResolvedValue({ User: ME });
    open("/my/add");
    await screen.findByText("Helping Hands");
    expect(navLink("SHCC_CS_NAV_MY_CAMPAIGNS")).toHaveAttribute("aria-current", "page");
  });

  it("marks Home only on Home", async () => {
    setToken("tok");
    calendarApi.getMe.mockResolvedValue({ User: ME });
    open("/my/changes/c1");
    await screen.findByText("Helping Hands");
    expect(navLink("SHCC_CS_NAV_MY_CAMPAIGNS")).toHaveAttribute("aria-current", "page");
    expect(navLink("SHCC_CS_NAV_HOME")).not.toHaveAttribute("aria-current");
  });

  it("shows the organisation's logo when the partner added one", async () => {
    setToken("tok");
    calendarApi.getMe.mockResolvedValue({ User: { ...ME, logoUrl: "/v1/partners/u1/logo?v=1" } });
    open();
    await screen.findByText("Helping Hands");
    expect(document.querySelector(".cs-org-logo")).toHaveAttribute("src", "/campaign-calendar/v1/partners/u1/logo?v=1");
  });

  it("counts new updates on the partner's campaigns on the bell", async () => {
    setToken("tok");
    calendarApi.getMe.mockResolvedValue({ User: ME });
    calendarApi.searchCampaigns.mockResolvedValue({ Campaigns: [raw()], totalCount: 1 });
    calendarApi.getCampaignHistory.mockResolvedValue({
      History: [
        { kind: "CAMPAIGN", action: "CREATED", time: Date.now() - 1000 },
        { kind: "CAMPAIGN", action: "UPDATED", time: Date.now() - 30 * 24 * 3600 * 1000 },
      ],
    });
    open();
    const bell = await screen.findByRole("link", { name: "SHCC_CS_BELL_NEW_ONE" });
    expect(bell).toHaveAttribute("href", "/my#cs-updates");
    expect(bell).toHaveTextContent("1");
    // Mark All as Read (on Home) clears the count.
    act(() => {
      saveProfile(ME.id, { seenAt: Date.now() });
    });
    expect(await screen.findByRole("link", { name: "SHCC_CS_BELL_NONE" })).not.toHaveTextContent("1");
  });

  it("sends a partner who has not finished first sign-in to set-up", async () => {
    setToken("tok");
    calendarApi.getMe.mockResolvedValue({ User: { ...ME, organisation: "" } });
    open();
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("/welcome"));
  });

  it("names the organisation generally until the partner is known", () => {
    setToken("tok");
    calendarApi.getMe.mockReturnValue(new Promise(() => {}));
    open();
    expect(screen.getByText("SHCC_CS_MY_ORGANISATION")).toBeInTheDocument();
    expect(screen.getByTestId("page")).toHaveTextContent("nobody");
  });

  it("on sign-out forgets the partner's data and goes to sign-in", async () => {
    setToken("tok");
    calendarApi.getMe.mockResolvedValue({ User: ME });
    const client = open();
    await screen.findByText("Helping Hands");
    client.setQueryData(MINE_KEY, []);
    act(() => {
      signOut();
    });
    expect(getToken()).toBeNull();
    expect(client.getQueryData(ME_KEY)).toBeUndefined();
    expect(client.getQueryData(MINE_KEY)).toBeUndefined();
    expect(screen.getByTestId("where")).toHaveTextContent("/sign-in");
  });

  describe("Back out of the console", () => {
    // The browser's own history (BrowserRouter): the globe, then the console's Home, then My Campaigns.
    const openInBrowser = async () => {
      window.history.replaceState(null, "", "/");
      window.history.pushState(null, "", "/my");
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={client}>
          <BrowserRouter>
            <Routes>
              <Route path="/my" element={<ConsoleShell />}>
                <Route index element={<><Link to="/my/campaigns">mine</Link><Link to="/all">calendar</Link></>} />
                <Route path="campaigns" element={<Page />} />
              </Route>
              <Route path="*" element={<Where />} />
            </Routes>
          </BrowserRouter>
        </QueryClientProvider>
      );
      await screen.findByText("Helping Hands");
    };
    const back = () =>
      act(async () => {
        window.history.back();
        await new Promise((r) => setTimeout(r, 30));
      });

    it("knows the console's own addresses", () => {
      expect(isConsolePath("/my")).toBe(true);
      expect(isConsolePath("/my/add")).toBe(true);
      expect(isConsolePath("/")).toBe(false);
      expect(isConsolePath("/sign-in")).toBe(false);
      expect(isConsolePath("/welcome")).toBe(false);
      expect(isConsolePath("/mystery")).toBe(false);
    });

    it("moves between console pages, but never falls back onto the globe", async () => {
      setToken("tok");
      calendarApi.getMe.mockResolvedValue({ User: ME });
      await openInBrowser();
      act(() => {
        screen.getByRole("link", { name: "mine" }).click();
      });
      expect(window.location.pathname).toBe("/my/campaigns");
      await back();
      expect(window.location.pathname).toBe("/my");
      expect(screen.getByRole("link", { name: "mine" })).toBeInTheDocument();
      await back();
      expect(window.location.pathname).toBe("/my");
      expect(screen.queryByTestId("where")).toBeNull();
      expect(screen.getByRole("link", { name: "mine" })).toBeInTheDocument();
    });

    it("leaves by a link to the public calendar", async () => {
      setToken("tok");
      calendarApi.getMe.mockResolvedValue({ User: ME });
      await openInBrowser();
      act(() => {
        screen.getByRole("link", { name: "calendar" }).click();
      });
      expect(screen.getByTestId("where")).toHaveTextContent("/all");
    });
  });
});
