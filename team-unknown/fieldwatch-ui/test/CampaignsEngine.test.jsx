// Campaigns with the engine as it is now: it does not name the one of the login and cannot list or open others, but it
// takes a login as user@campaign. The engine is faked at fetch(). All records here are made up.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

globalThis.ResizeObserver = class { observe() {} disconnect() {} };
window.scrollTo = () => {};

const WAIT = { timeout: 5_000 };
const PASSWORDS = { cm1: "made-up-1", "cm1@CMP-2": "made-up-2" };
const reply = (status, body) => new Response(JSON.stringify(body), { status });
const refused = () => reply(400, { error: "invalid_request", error_description: "Invalid login credentials" });
let logins, lists, level, onDemand, App, ToastProvider;

const ROLE = { 1: "FIELD_SUPERVISOR", 3: "CAMPAIGN_MANAGER" };

/** On-demand mode: nothing is checked before the first _create, and that one is over by the next question. */
function analysis(path) {
  const run = (status) => ({ id: 1, campaignNumber: "CMP-1", status, dataUntil: Date.parse("2026-01-15T12:00:00Z"), found: status === "COMPLETED" ? { newRecords: 95, workers: 2, flagsRaised: 1, flagsUpdated: 0 } : null });
  if (path.endsWith("_create")) {
    onDemand.done = true;
    return reply(202, { Analysis: run("QUEUED") });
  }
  return reply(200, { Current: { mode: "ON_DEMAND", mayStart: level === 3, runningId: null, analysedUntil: onDemand.done ? run().dataUntil : null }, TotalCount: 0, Analyses: onDemand.done ? [run("COMPLETED")] : [] });
}

/** Which campaign answers follows from the token, as in the engine. */
function engine(url, { body }) {
  const path = url.split("?")[0].replace("/fieldwatch", "");
  if (path === "/health") return reply(200, { status: "UP", data: onDemand && !onDemand.done ? "not_analysed" : "ready" });
  if (path === "/user/oauth/token") {
    const { username, password } = Object.fromEntries(new URLSearchParams(body));
    logins.push(username);
    return PASSWORDS[username] === password ? reply(200, { access_token: username, UserRequest: { tenantId: "st" } }) : refused();
  }
  const campaignNumber = JSON.parse(body).RequestInfo.authToken?.includes("@") ? "CMP-2" : "CMP-1";
  if (path === "/supervisor/v1/_search") return reply(200, { Supervisor: { userName: "cm1", tenantId: "st", roles: [ROLE[level]], assignments: [{ areaPath: "d1/", level, role: ROLE[level] }], ...(onDemand && { campaign: { id: campaignNumber, name: null, day: "2026-01-15", tz: "Asia/Kolkata" } }) } });
  if (path.startsWith("/analysis/v1/") && onDemand) return analysis(path);
  if (path === "/suggestion/v1/_search") return reply(200, { campaignNumber, Suggestions: [] });
  if (path === "/campaign/v1/_search" && lists) return reply(200, { Campaigns: ["CMP-1", "CMP-2"].map((id) => ({ campaignNumber: id, running: true })) });
  if (path === "/user/_logout") return reply(200, {});
  return reply(404, { status: 404, error: "Not Found" });
}

beforeEach(async () => {
  vi.stubEnv("VITE_USE_MOCK", "false");
  vi.resetModules();
  logins = [];
  lists = false;
  level = 3;
  onDemand = null;
  vi.stubGlobal("fetch", async (url, options = {}) => engine(url, options));
  App = (await import("../src/App.jsx")).default;
  ({ ToastProvider } = await import("../src/components/ui.jsx"));
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

const fill = async (label, value) => fireEvent.change(await screen.findByLabelText(label, { selector: "input" }, WAIT), { target: { value } });
const press = (name) => fireEvent.click(screen.getByRole("button", { name }));

const login = async () => {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={["/login"]}><ToastProvider><App /></ToastProvider></MemoryRouter>
    </QueryClientProvider>);
  await fill(/User ID/, "cm1");
  await fill(/Password/, PASSWORDS.cm1);
  press("Login");
};

/** The engine cannot list campaigns, so there is one card: the campaign of the login. */
const enter = async () => fireEvent.click(await screen.findByRole("button", { name: /CMP-1/ }, WAIT));

test("the engine of now: one card with the campaign ID, no form, and the dashboard names the campaign", async () => {
  await login();
  expect(await screen.findByText(/cannot list your other campaigns yet/, {}, WAIT)).toBeTruthy();
  expect(screen.queryByLabelText(/Password/)).toBeNull();
  await enter();
  expect(await screen.findByTitle("CMP-1", {}, WAIT)).toBeTruthy();
  expect(screen.queryByText("Choose a campaign")).toBeNull();
  expect(screen.queryByRole("link", { name: "Change campaign" })).toBeNull();
}, 20_000);

test("an engine that lists campaigns but cannot open one asks only for the password", async () => {
  lists = true;
  await login();
  fireEvent.click(await screen.findByRole("button", { name: /CMP-2/ }, WAIT));
  await fill(/Password/, "wrong");
  expect(screen.queryByLabelText(/Campaign ID/)).toBeNull();
  press("Open campaign");
  expect(await screen.findByText(/CMP-2 did not open/, {}, WAIT)).toBeTruthy();
  expect(screen.getByLabelText(/Password/, { selector: "input" }).value).toBe("");
  await fill(/Password/, PASSWORDS["cm1@CMP-2"]);
  press("Open campaign");
  expect(await screen.findByRole("link", { name: "Change campaign" }, WAIT)).toBeTruthy();
  expect(await screen.findByTitle("CMP-2", {}, WAIT)).toBeTruthy(); // the header names the campaign that is open now
  expect(logins).toEqual(["cm1", "cm1@CMP-2", "cm1@CMP-2"]);
}, 20_000);

test("before the first analysis a manager is sent to the Analyse button, and the message goes once it has run", async () => {
  onDemand = { done: false };
  await login();
  await enter();
  expect(await screen.findByText("This campaign is not analysed yet", {}, WAIT)).toBeTruthy();
  expect(screen.queryByText("The campaign day is not loaded")).toBeNull();
  fireEvent.click(within(screen.getByRole("main")).getByRole("link", { name: "Campaign review" }));
  const button = await screen.findByRole("button", { name: "Analyse" }, WAIT);
  expect(screen.queryByText("This campaign is not analysed yet")).toBeNull(); // the card says it
  await waitFor(() => expect(button.disabled).toBe(false));
  fireEvent.click(button);
  expect(await screen.findByText("95 new records from 2 workers. 1 new flag.", {}, WAIT)).toBeTruthy();
  fireEvent.click(within(screen.getByRole("navigation", { name: "Main" })).getByRole("link", { name: "Flags" }));
  expect(await screen.findByRole("heading", { name: "Reported flags" }, WAIT)).toBeTruthy();
  await waitFor(() => expect(screen.queryByText("This campaign is not analysed yet")).toBeNull());
}, 20_000);

test("a supervisor reads who starts the analysis, without a link to a page they do not have", async () => {
  onDemand = { done: false };
  level = 1;
  await login();
  expect(await screen.findByText("New flags appear after a campaign manager starts an analysis.", {}, WAIT)).toBeTruthy();
  expect(screen.queryByRole("link", { name: "Campaign review" })).toBeNull();
}, 20_000);
