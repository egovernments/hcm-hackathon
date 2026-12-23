import { act, screen, waitFor } from "@testing-library/react";
import SignInPage from "./SignInPage";
import { renderGoogleButton } from "./googleSignIn";
import { getToken, setToken } from "./session";
import { ME_KEY } from "./useConsole";
import { calendarApi } from "../../services/calendarApi";
import { track } from "../../telemetry";
import { renderAt } from "../../../tests/features/console/helpers";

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
    expect(screen.getByRole("link", { name: "SHCC_CS_BACK_TO_CALENDAR" })).toHaveAttribute("href", "/");
    expect(document.title).toBe("SHCC_CS_SIGN_IN_TITLE · SHCC_APP_TITLE");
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

  it("says when Google's button cannot load", async () => {
    withClientId();
    renderGoogleButton.mockRejectedValue(new Error("blocked"));
    renderAt(<SignInPage />, { path: "/sign-in" });
    expect(await screen.findByRole("alert")).toHaveTextContent("SHCC_CS_SIGN_IN_NO_GOOGLE");
  });

  it("skips the page for a partner already signed in", () => {
    setToken("tok");
    renderAt(<SignInPage />, { path: "/sign-in" });
    expect(screen.getByTestId("where")).toHaveTextContent("/my");
  });
});
