import { StrictMode } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import SignInPage from "./SignInPage";
import { clearDraft, saveDraft } from "./draftStore";
import { readGoogleReturn, startGoogleSignIn } from "./googleSignIn";
import { getToken, setToken } from "./session";
import { ME_KEY } from "./useConsole";
import { calendarApi } from "../../services/calendarApi";
import { track } from "../../telemetry";
import { renderAt, Where } from "../../../tests/features/console/helpers";

jest.mock("./googleSignIn", () => ({ readGoogleReturn: jest.fn(() => null), startGoogleSignIn: jest.fn() }));
jest.mock("../../services/calendarApi", () => ({ calendarApi: { signInWithGoogle: jest.fn() } }));
jest.mock("../../telemetry", () => ({ track: jest.fn(), EVENTS: { LOGIN: "login" } }));

const withClientId = () => {
  window.globalConfigs = { getConfig: (key) => (key === "GOOGLE_CLIENT_ID" ? "client-1" : undefined) };
};

/** Opens the page as Google sends people back to it, with this answer. */
const backFromGoogle = async (answer, options = {}) => {
  readGoogleReturn.mockReturnValue(answer);
  const utils = renderAt(<SignInPage />, { path: "/sign-in", hash: "#id_token=x&state=y", ...options });
  await act(async () => {});
  return utils;
};

const button = () => screen.getByRole("button", { name: "SHCC_CS_CONTINUE_WITH_GOOGLE" });

describe("SignInPage", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    readGoogleReturn.mockReturnValue(null);
    delete window.globalConfigs;
  });

  it("is step 1 of the sign-up card, as in the prototype: the Google picture, Step 1 of 6 and the first bar", () => {
    withClientId();
    const { container } = renderAt(<SignInPage />, { path: "/sign-in" });
    expect(container.querySelector(".sf-card .sf-panel svg.sf-art")).toBeInTheDocument();
    expect(screen.getByText("SHCC_SU_STEP_OF")).toBeInTheDocument();
    expect(container.querySelectorAll(".sf-bar span")).toHaveLength(6);
    expect(container.querySelectorAll(".sf-bar span.is-on")).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1, name: "SHCC_CS_SIGN_IN_TITLE" })).toHaveFocus();
    expect(screen.getByText("SHCC_CS_SIGN_IN_NOTE")).toBeInTheDocument();
    // "Continue with Google" is a DIGIT primary Button, the main action pinned to the bottom like every step's.
    expect(container.querySelector(".sf-actions")).toContainElement(button());
    expect(button()).toHaveAttribute("data-variation", "primary");
    expect(button()).toBeEnabled();
  });

  it("goes to Google's sign-in page from our DIGIT Button, to come back to the console", () => {
    withClientId();
    renderAt(<SignInPage />, { path: "/sign-in" });
    fireEvent.click(button());
    expect(startGoogleSignIn).toHaveBeenCalledWith({ clientId: "client-1", from: "/my" });
    expect(button()).toBeDisabled();
  });

  it("remembers the page that asked for sign-in while the person is at Google", () => {
    withClientId();
    renderAt(<SignInPage />, { path: "/sign-in", state: { from: "/my/add" } });
    fireEvent.click(button());
    expect(startGoogleSignIn).toHaveBeenCalledWith({ clientId: "client-1", from: "/my/add" });
  });

  it("says sign-in is off when this calendar has no Google client id", () => {
    renderAt(<SignInPage />, { path: "/sign-in" });
    expect(screen.getByRole("alert")).toHaveTextContent("SHCC_CS_SIGN_IN_OFF");
    expect(screen.queryByRole("button", { name: "SHCC_CS_CONTINUE_WITH_GOOGLE" })).toBeNull();
    expect(screen.getByRole("heading", { level: 1, name: "SHCC_CS_SIGN_IN_TITLE" })).toBeInTheDocument();
    expect(screen.getByText("SHCC_CS_SIGN_IN_OFF_TITLE")).toBeInTheDocument();
    expect(document.title).toBe("SHCC_CS_SIGN_IN_TITLE · SHCC_APP_TITLE");
  });

  it("goes to the public calendar from the logo", () => {
    renderAt(<SignInPage />, { path: "/sign-in" });
    fireEvent.click(screen.getByRole("link", { name: "SHCC_CS_LOGO_LINK" }));
    expect(screen.getByTestId("where")).toHaveTextContent(/^\/$/);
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

  it("reads Google's answer from the address it was sent back to", async () => {
    withClientId();
    await backFromGoogle(null);
    expect(readGoogleReturn).toHaveBeenCalledWith("#id_token=x&state=y");
  });

  it("back from Google, signs in with the ID token and goes to the console", async () => {
    withClientId();
    calendarApi.signInWithGoogle.mockResolvedValue({ token: "tok", User: { name: "Amina", organisation: "Helping Hands" } });
    const { queryClient } = await backFromGoogle({ idToken: "id-token" });
    expect(calendarApi.signInWithGoogle).toHaveBeenCalledWith("id-token");
    expect(getToken()).toBe("tok");
    expect(queryClient.getQueryData(ME_KEY)).toEqual({ name: "Amina", organisation: "Helping Hands" });
    expect(track).toHaveBeenCalledWith("login", { method: "google" });
    expect(screen.getByTestId("where")).toHaveTextContent("/my");
  });

  it("uses the ID token once, even when React runs effects twice", async () => {
    withClientId();
    readGoogleReturn.mockReturnValue({ idToken: "id-token" });
    calendarApi.signInWithGoogle.mockReturnValue(new Promise(() => {}));
    renderAt(
      <StrictMode>
        <SignInPage />
      </StrictMode>,
      { path: "/sign-in" }
    );
    await act(async () => {});
    expect(calendarApi.signInWithGoogle).toHaveBeenCalledTimes(1);
  });

  it("asks a partner signing in for the first time a few questions first", async () => {
    withClientId();
    calendarApi.signInWithGoogle.mockResolvedValue({ token: "tok", User: { id: "u1", name: "Amina", organisation: "" } });
    await backFromGoogle({ idToken: "id-token", from: "/my/add" });
    expect(getToken()).toBe("tok");
    expect(screen.getByTestId("where")).toHaveTextContent("/welcome");
  });

  it("goes back to the page that asked for sign-in", async () => {
    withClientId();
    calendarApi.signInWithGoogle.mockResolvedValue({ token: "tok" });
    const { queryClient } = await backFromGoogle({ idToken: "id-token", from: "/my/add" });
    expect(queryClient.getQueryData(ME_KEY)).toBeNull();
    expect(screen.getByTestId("where")).toHaveTextContent("/my/add");
  });

  it("says the campaign started before signing in is kept, and returns to it", () => {
    withClientId();
    saveDraft({ start: "2099-03-01" });
    renderAt(<SignInPage />, { path: "/sign-in" });
    expect(screen.getByText("SHCC_CS_SIGN_IN_LEAD_DRAFT")).toBeInTheDocument();
    fireEvent.click(button());
    expect(startGoogleSignIn).toHaveBeenCalledWith({ clientId: "client-1", from: "/my/add" });
    fireEvent.click(screen.getByRole("button", { name: "SHCC_BACK" }));
    expect(screen.getByTestId("where")).toHaveTextContent("/add");
    clearDraft();
  });

  it("says when the service has sign-in off", async () => {
    withClientId();
    calendarApi.signInWithGoogle.mockRejectedValue(Object.assign(new Error("off"), { code: "GOOGLE_SIGN_IN_OFF" }));
    await backFromGoogle({ idToken: "id-token" });
    expect(screen.getByRole("alert")).toHaveTextContent("SHCC_CS_SIGN_IN_OFF");
  });

  it("treats a 503 as sign-in off", async () => {
    withClientId();
    calendarApi.signInWithGoogle.mockRejectedValue(Object.assign(new Error("down"), { status: 503 }));
    await backFromGoogle({ idToken: "id-token" });
    expect(screen.getByRole("alert")).toHaveTextContent("SHCC_CS_SIGN_IN_OFF");
  });

  it("shows it is signing in, then says when sign-in failed", async () => {
    withClientId();
    let fail;
    calendarApi.signInWithGoogle.mockReturnValue(new Promise((resolve, reject) => (fail = reject)));
    await backFromGoogle({ idToken: "id-token" });
    expect(screen.getByRole("status")).toHaveTextContent("SHCC_CS_SIGNING_IN...");
    expect(button()).toBeDisabled();
    await act(async () => fail(Object.assign(new Error("bad"), { status: 401 })));
    expect(screen.getByRole("alert")).toHaveTextContent("SHCC_CS_SIGN_IN_FAILED");
    expect(button()).toBeEnabled();
  });

  it("says when the person cancelled at Google, and lets them try again", async () => {
    withClientId();
    await backFromGoogle({ error: "access_denied" });
    expect(screen.getByRole("alert")).toHaveTextContent("SHCC_CS_SIGN_IN_CANCELLED");
    expect(calendarApi.signInWithGoogle).not.toHaveBeenCalled();
    fireEvent.click(button());
    expect(startGoogleSignIn).toHaveBeenCalled();
  });

  it("refuses an answer that is not for its own request", async () => {
    withClientId();
    await backFromGoogle({ error: "not_ours" });
    expect(screen.getByRole("alert")).toHaveTextContent("SHCC_CS_SIGN_IN_FAILED");
    expect(calendarApi.signInWithGoogle).not.toHaveBeenCalled();
  });

  it("skips the page for a partner already signed in", () => {
    setToken("tok");
    renderAt(<SignInPage />, { path: "/sign-in" });
    expect(screen.getByTestId("where")).toHaveTextContent("/my");
  });
});
