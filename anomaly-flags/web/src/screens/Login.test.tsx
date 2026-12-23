import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { App } from "../App";
import { fakeApi } from "../test/fakeApi";
import { detail, investigation, state } from "../test/fixtures";

vi.mock("../components/FlagMap", () => ({
  FlagMap: ({ label }: { label: string }) => <div role="region" aria-label={label} />,
}));

const options = [
  { id: "M-1", name: "Campaign Manager", role: "manager" },
  { id: "S-1", name: "Supervisor A", role: "supervisor" },
];
const login = { token: "tok-1", expires_in: 28800, user: { id: "S-1", name: "Supervisor A", role: "supervisor" } };

describe("sign-in", () => {
  it("lists the accounts, signs in, and shows the overview with the flags of the team", async () => {
    const f = fakeApi({
      "GET /login-options": { body: options },
      "POST /login": { body: login },
      "GET /state": { body: state() },
      "GET /flags/1": { body: detail({ flag: { ...detail().flag, id: 1 } }) },
      "GET /flags/1/investigation": { body: investigation() },
    });
    render(<App />);
    await userEvent.selectOptions(await screen.findByLabelText("User"), "S-1");
    await userEvent.type(screen.getByLabelText("PIN"), "1234");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("heading", { name: "1 worker to speak to" })).toBeInTheDocument();
    expect(screen.getByText("45 units unaccounted for")).toBeInTheDocument();
    expect(screen.getByText("Synthetic data")).toBeInTheDocument();
    expect(f.calls.find((c) => c.path === "/state")?.headers["X-Token"]).toBe("tok-1");
  });

  it("falls back to typing the user id when the engine lists no accounts", async () => {
    fakeApi({
      "GET /login-options": { body: [] },
      "POST /login": { status: 401, body: { detail: "Wrong user or PIN" } },
    });
    render(<App />);
    await userEvent.type(await screen.findByLabelText("User"), "S-9");
    await userEvent.type(screen.getByLabelText("PIN"), "nope");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Wrong user or PIN");
  });

  it("tells the person how long to wait after too many attempts", async () => {
    fakeApi({
      "GET /login-options": { body: options },
      "POST /login": { status: 429, body: { detail: "Too many" }, headers: { "Retry-After": "30" } },
    });
    render(<App />);
    await userEvent.type(await screen.findByLabelText("PIN"), "x");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Wait 30 seconds");
  });

  it("does not offer to sign in without a PIN", async () => {
    fakeApi({ "GET /login-options": { body: options } });
    render(<App />);
    await screen.findByLabelText("User");
    expect(screen.getByRole("button", { name: "Sign in" })).toBeDisabled();
  });
});

describe("a session that ends", () => {
  it("returns to sign-in with an explanation when the engine says the session is over", async () => {
    window.sessionStorage.setItem("niramaya.session", JSON.stringify({ token: "old", user: login.user }));
    fakeApi({
      "GET /state": { status: 401, body: { detail: "Not signed in" } },
      "GET /login-options": { body: options },
    });
    render(<App />);
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Your session has ended"));
    expect(screen.getByRole("form", { name: "Sign in" })).toBeInTheDocument();
    expect(window.sessionStorage.getItem("niramaya.session")).toBeNull();
  });

  it("keeps the last information on screen and says so when the engine cannot be reached later", async () => {
    window.sessionStorage.setItem("niramaya.session", JSON.stringify({ token: "t", user: login.user }));
    let n = 0;
    fakeApi({ "GET /state": () => (++n === 1 ? { body: state() } : { status: 502, body: { detail: "bad gateway" } }) });
    const { LiveProvider } = await import("../live");
    const { Shell } = await import("../Shell");
    const { SessionProvider } = await import("../session");
    render(
      <SessionProvider>
        <LiveProvider pollMs={30}>
          <Shell page="flags" flagOpen={false}>
            content
          </Shell>
        </LiveProvider>
      </SessionProvider>,
    );
    expect(await screen.findByText(/Lost contact with the engine/)).toBeInTheDocument();
    expect(screen.getByText(/SMC 2026 - Cycle 1/)).toBeInTheDocument();
  });
});
