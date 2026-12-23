import { act, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useOutletContext } from "react-router-dom";
import ConsoleShell, { initials } from "./ConsoleShell";
import { getToken, setToken } from "./session";
import { ME_KEY, MINE_KEY } from "./useConsole";
import { calendarApi } from "../../services/calendarApi";
import { ME, Where } from "../../../tests/features/console/helpers";

jest.mock("../../services/calendarApi", () => ({ calendarApi: { getMe: jest.fn() } }));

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
          </Route>
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
  return client;
};

describe("ConsoleShell", () => {
  beforeEach(() => jest.clearAllMocks());

  it("makes initials from a name", () => {
    expect(initials("Helping hands trust")).toBe("HH");
    expect(initials("  unicef ")).toBe("U");
    expect(initials("")).toBe("?");
    expect(initials(null)).toBe("?");
  });

  it("sends anyone not signed in to the sign-in page", () => {
    open();
    expect(screen.getByTestId("where")).toHaveTextContent("/sign-in");
  });

  it("frames the page with the partner's organisation and the navigation", async () => {
    setToken("tok");
    calendarApi.getMe.mockResolvedValue({ User: ME });
    open("/my/campaigns");
    expect(await screen.findByText("Helping Hands")).toBeInTheDocument();
    expect(screen.getByTestId("page")).toHaveTextContent("Amina Okafor");
    expect(screen.getByText("HH")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /SHCC_CS_NAV_MY_CAMPAIGNS/ })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: /SHCC_CS_NAV_HOME/ })).not.toHaveAttribute("aria-current");
    expect(screen.getByRole("link", { name: /SHCC_CS_ADD_CAMPAIGN/ })).toHaveAttribute("href", "/my/add");
    expect(screen.getByRole("link", { name: "SHCC_CS_PUBLIC_CALENDAR" })).toHaveAttribute("href", "/");
  });

  it("names the organisation generally until the partner sets one", () => {
    setToken("tok");
    calendarApi.getMe.mockReturnValue(new Promise(() => {}));
    open();
    expect(screen.getByText("SHCC_CS_MY_ORGANISATION")).toBeInTheDocument();
    expect(screen.getByTestId("page")).toHaveTextContent("nobody");
  });

  it("signs out: forgets the partner's data and goes to sign-in", async () => {
    setToken("tok");
    calendarApi.getMe.mockResolvedValue({ User: ME });
    const client = open();
    await screen.findByText("Helping Hands");
    client.setQueryData(MINE_KEY, []);
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: /SHCC_CS_SIGN_OUT/ }));
    });
    expect(getToken()).toBeNull();
    expect(client.getQueryData(ME_KEY)).toBeUndefined();
    expect(client.getQueryData(MINE_KEY)).toBeUndefined();
    expect(screen.getByTestId("where")).toHaveTextContent("/sign-in");
  });
});
