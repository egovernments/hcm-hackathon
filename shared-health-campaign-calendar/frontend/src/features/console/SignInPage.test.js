import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import SignInPage from "./SignInPage";
import { renderGoogleButton } from "./googleSignIn";
import { getToken, setToken } from "./session";
import { ME_KEY } from "./useConsole";
import { calendarApi } from "../../services/calendarApi";
import { track } from "../../telemetry";
import { renderAt, Where } from "../../../tests/features/console/helpers";

jest.mock("./googleSignIn", () => ({ renderGoogleButton: jest.fn() }));
jest.mock("../../services/calendarApi", () => ({ calendarApi: { signInWithGoogle: jest.fn() } }));
jest.mock("../../telemetry", () => ({ track: jest.fn(), EVENTS: { LOGIN: "login" } }));

const withClientId = () => {
  window.globalConfigs = { getConfig: (key) => (key === "GOOGLE_CLIENT_ID" ? "client-1" : undefined) };
};

/** Renders the page and gives back the ID-token callback Google would call. */
const open = async (options) => {
  let onIdToken;
  renderGoogleButton.mockImplementation((el, id, cb) => {
    onIdToken = cb;
    return Promise.resolve();
  });
  const utils = renderAt(<SignInPage />, { path: "/sign-in", ...options });
  await waitFor(() => expect(renderGoogleButton).toHaveBeenCalled());
  return {
    ...utils,
    signIn: (token) =>
      act(async () => {
        await onIdToken(token);
      }),
    callback: (token) => onIdToken(token),
  };
};

describe("SignInPage", () => {
  beforeEach(() => jest.clearAllMocks());

  it("says sign-in is off when this calendar has no Google client id", () => {
    renderAt(<SignInPage />, { path: "/sign-in" });
    expect(screen.getByRole("alert")).toHaveTextContent("SHCC_CS_SIGN_IN_OFF");
    expect(renderGoogleButton).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { level: 1, name: "SHCC_CS_SIGN_IN_TITLE" })).toBeInTheDocument();
    expect(screen.getByText("SHCC_CS_SIGN_IN_OFF_TITLE")).toBeInTheDocument();
    expect(document.title).toBe("SHCC_CS_SIGN_IN_TITLE · SHCC_APP_TITLE");
  });

  it("goes home with Back when the sign-in page was opened directly", () => {
    renderAt(<SignInPage />, { path: "/sign-in" });
    fireEvent.click(screen.getByRole("button", { name: "SHCC_BACK" }));
    expect(screen.getByTestId("where")).toHaveTextContent(/^\/$/);
  });

  it("goes back to the page before with Back", () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={["/all", "/sign-in"]} initialIndex={1}>
          <Routes>
            <Route path="/sign-in" element={<SignInPage />} />
            <Route path="*" element={<Where />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );
    fireEvent.click(screen.getByRole("button", { name: "SHCC_BACK" }));
    expect(screen.getByTestId("where")).toHaveTextContent("/all");
  });

  it("signs in with Google and goes to the console", async () => {
    withClientId();
    calendarApi.signInWithGoogle.mockResolvedValue({ token: "tok", User: { name: "Amina" } });
    const { signIn, queryClient } = await open();
    expect(renderGoogleButton.mock.calls[0][1]).toBe("client-1");
    await signIn("id-token");
    expect(calendarApi.signInWithGoogle).toHaveBeenCalledWith("id-token");
    expect(getToken()).toBe("tok");
    expect(queryClient.getQueryData(ME_KEY)).toEqual({ name: "Amina" });
    expect(track).toHaveBeenCalledWith("login", { method: "google" });
    expect(screen.getByTestId("where")).toHaveTextContent("/my");
  });

  it("goes back to the page that asked for sign-in", async () => {
    withClientId();
    calendarApi.signInWithGoogle.mockResolvedValue({ token: "tok" });
    const { signIn, queryClient } = await open({ state: { from: "/my/add" } });
    await signIn("id-token");
    expect(queryClient.getQueryData(ME_KEY)).toBeNull();
    expect(screen.getByTestId("where")).toHaveTextContent("/my/add");
  });

  it("says when the service has sign-in off", async () => {
    withClientId();
    calendarApi.signInWithGoogle.mockRejectedValue(Object.assign(new Error("off"), { code: "GOOGLE_SIGN_IN_OFF" }));
    const { signIn } = await open();
    await signIn("id-token");
    expect(screen.getByRole("alert")).toHaveTextContent("SHCC_CS_SIGN_IN_OFF");
  });

  it("treats a 503 as sign-in off", async () => {
    withClientId();
    calendarApi.signInWithGoogle.mockRejectedValue(Object.assign(new Error("down"), { status: 503 }));
    const { signIn } = await open();
    await signIn("id-token");
    expect(screen.getByRole("alert")).toHaveTextContent("SHCC_CS_SIGN_IN_OFF");
  });

  it("says when sign-in failed", async () => {
    withClientId();
    let fail;
    calendarApi.signInWithGoogle.mockReturnValue(new Promise((resolve, reject) => (fail = reject)));
    const { callback } = await open();
    act(() => {
      callback("id-token");
    });
    expect(await screen.findByRole("status")).toHaveTextContent("SHCC_CS_SIGNING_IN...");
    await act(async () => fail(Object.assign(new Error("bad"), { status: 401 })));
    expect(screen.getByRole("alert")).toHaveTextContent("SHCC_CS_SIGN_IN_FAILED");
  });

  it("shows our DIGIT Button under Google's button, which takes the click and is the one keyboards reach", async () => {
    withClientId();
    const { container } = await open();
    const hit = renderGoogleButton.mock.calls[0][0];
    expect(hit).toHaveClass("gsi-hit");
    expect(hit).toBeVisible();
    const face = container.querySelector(".gsi-face");
    expect(face).toHaveAttribute("aria-hidden", "true");
    expect(face).toHaveAttribute("inert");
    const digit = within(face).getByRole("button", { hidden: true, name: "SHCC_CS_CONTINUE_WITH_GOOGLE" });
    expect(digit).toHaveAttribute("data-variation", "primary");
    await waitFor(() => expect(digit).toBeEnabled());
  });

  it("says when Google's button cannot load", async () => {
    withClientId();
    renderGoogleButton.mockRejectedValue(new Error("blocked"));
    const { container } = renderAt(<SignInPage />, { path: "/sign-in" });
    expect(await screen.findByRole("alert")).toHaveTextContent("SHCC_CS_SIGN_IN_NO_GOOGLE");
    expect(container.querySelector(".gsi-hit")).not.toBeVisible();
    expect(within(container.querySelector(".gsi-face")).getByRole("button", { hidden: true })).toBeDisabled();
  });

  it("skips the page for a partner already signed in", () => {
    setToken("tok");
    renderAt(<SignInPage />, { path: "/sign-in" });
    expect(screen.getByTestId("where")).toHaveTextContent("/my");
  });
});
