// The campaign manager's choice of a campaign, between the login and the dashboard. All data is made up.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "../src/components/ui.jsx";
import App from "../src/App.jsx";
import { FieldWatchService as S } from "../src/services/fieldwatch/FieldWatchService.js";
import { ApiError } from "../src/services/errors.js";
import { as, call } from "./mockCall.js";

globalThis.ResizeObserver = class { observe() {} disconnect() {} };
window.scrollTo = () => {};
beforeEach(() => sessionStorage.clear());
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const WAIT = { timeout: 5_000 };
const open = (path) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={[path]}><ToastProvider><App /></ToastProvider></MemoryRouter>
  </QueryClientProvider>);
const loginAs = async (name, path = "/login") => {
  open(path);
  fireEvent.click(await screen.findByRole("button", { name: new RegExp(name) }, WAIT));
};
const chooser = () => screen.findByRole("heading", { name: "Choose a campaign" }, WAIT);
const card = (name) => screen.findByRole("button", { name: new RegExp(name) }, WAIT);
const cards = () => [...document.querySelectorAll(".fw-campaign-card b")].map((b) => b.textContent);
const header = async () => within((await screen.findByRole("banner", {}, WAIT)));
const missing = () => new ApiError(404, { message: "not there" });

test("a campaign manager chooses a campaign after the login; one that FieldWatch does not run cannot be opened", async () => {
  await loginAs("Samuel Mensah");
  await chooser();
  await card("round 2");
  expect(cards()).toEqual(["Seed campaign, round 2 (synthetic)", "Seed campaign, round 1 (synthetic)", "Seed bednet campaign (synthetic)"]);
  const off = await card("bednet");
  expect(off.disabled).toBe(true);
  expect(within(off).getByText("Not set up")).toBeTruthy();
  expect(within(await card("round 1")).getByText("9 May 2026 to 13 May 2026")).toBeTruthy();
  expect(screen.queryByLabelText(/Campaign ID/)).toBeNull(); // the list makes typing needless
  fireEvent.click(await card("round 2"));
  expect((await header()).getByText("Seed campaign, round 2 (synthetic)")).toBeTruthy();
}, 20_000);

test("another campaign opens with its own day and flags, and the way back is in the header", async () => {
  await loginAs("Samuel Mensah");
  fireEvent.click(await card("round 1"));
  const top = await header();
  expect(top.getByText("Seed campaign, round 1 (synthetic)")).toBeTruthy();
  expect(top.getByText(/^13 May/)).toBeTruthy();
  fireEvent.click(await top.findByRole("link", { name: "Change campaign" }, WAIT));
  await chooser();
  expect(within(await card("round 1")).getByText("Current")).toBeTruthy();
  expect(cards()[0]).toBe("Seed campaign, round 1 (synthetic)");
}, 20_000);

test("the page asked for before the login opens in the campaign of the login", async () => {
  await loginAs("Samuel Mensah", "/scoreboard");
  await chooser();
  fireEvent.click(await card("round 2"));
  expect(await screen.findByRole("heading", { name: "Scoreboard" }, WAIT)).toBeTruthy();
}, 20_000);

test("no choice for a supervisor, or with one campaign", async () => {
  await loginAs("Meera Nair");
  expect((await header()).queryByRole("link", { name: "Change campaign" })).toBeNull();
  expect(screen.queryByText("Choose a campaign")).toBeNull();
  cleanup();
  sessionStorage.clear();
  vi.spyOn(S, "campaigns").mockResolvedValue([{ campaignNumber: "CMP-SEED-7", campaignName: "The only one", running: true }]);
  await loginAs("Samuel Mensah");
  const top = await header();
  await waitFor(() => expect(S.campaigns).toHaveBeenCalled());
  await waitFor(() => expect(top.queryByRole("link", { name: "Change campaign" })).toBeNull());
}, 20_000);

test("an engine that cannot list campaigns shows the one of the login, and says so", async () => {
  vi.spyOn(S, "campaigns").mockRejectedValue(missing());
  await loginAs("Samuel Mensah", "/scoreboard");
  await chooser();
  const own = await card("round 2");
  expect(cards()).toEqual(["Seed campaign, round 2 (synthetic)"]);
  expect(screen.getByText(/cannot list your other campaigns yet/)).toBeTruthy();
  expect(screen.queryByRole("textbox")).toBeNull(); // nothing to type
  fireEvent.click(own);
  expect(await screen.findByRole("heading", { name: "Scoreboard" }, WAIT)).toBeTruthy();
  expect((await header()).queryByRole("link", { name: "Change campaign" })).toBeNull();
}, 20_000);

test("a list that failed to load can be asked for again, and the campaign of the login still opens", async () => {
  const real = S.campaigns;
  vi.spyOn(S, "campaigns").mockRejectedValueOnce(new ApiError(500, { message: "The list is away." })).mockImplementation(real);
  await loginAs("Samuel Mensah");
  expect(await screen.findByText("The list is away.", {}, WAIT)).toBeTruthy();
  expect(cards()).toEqual(["Seed campaign, round 2 (synthetic)"]);
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await card("round 1")).toBeTruthy();
}, 20_000);

test("an engine that lists campaigns but cannot open one asks for the login again", async () => {
  const real = S.openCampaign;
  vi.spyOn(S, "openCampaign").mockImplementation((to) => (to.password === undefined ? Promise.reject(missing()) : real(to)));
  await loginAs("Samuel Mensah");
  fireEvent.click(await card("round 1"));
  expect(await screen.findByRole("heading", { name: /^Open Seed campaign, round 1/ }, WAIT)).toBeTruthy();
  expect(screen.queryByText("not there")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Open campaign" }));
  expect((await header()).getByText("Seed campaign, round 1 (synthetic)")).toBeTruthy();
  expect(S.openCampaign).toHaveBeenLastCalledWith({ userId: "cm-samuel", campaignNumber: "CMP-SEED-6", password: "" });
}, 20_000);

test("a long list starts with six, and shows the rest when asked", async () => {
  vi.spyOn(S, "campaigns").mockResolvedValue(Array.from({ length: 9 }, (_, i) => ({ campaignNumber: `CMP-${i}`, startDate: (i + 1) * 86_400_000, running: i < 2 })));
  as("cm-samuel");
  open("/campaigns");
  await chooser();
  await card("CMP-1");
  expect(cards()).toEqual(["Seed campaign, round 2 (synthetic)", "CMP-1", "CMP-0", "CMP-8", "CMP-7", "CMP-6"]); // the login's own is not in this list
  fireEvent.click(screen.getByRole("button", { name: "Show all 10 campaigns" }));
  expect(cards()).toHaveLength(10);
}, 20_000);

// ------------------------------------------------------- the sample campaigns

const months = (list) => new Set(list.map((f) => new Date(f.eventAt).toISOString().slice(0, 7)));
const flags = async () => (await call("/flag/v1/_search", { Flag: {} }, { limit: 100, offset: 0 })).Flags;

test("each sample campaign keeps its own flags, dates and changes", async () => {
  as("sup-aisha@CMP-SEED-6");
  const old = await flags();
  expect(new Set(old.map((f) => f.campaignNumber))).toEqual(new Set(["CMP-SEED-6"]));
  expect(months(old)).toEqual(new Set(["2026-05"]));
  const opened = (await call("/flag/v1/_search", { Flag: { id: [old[0].id] } }, { limit: 1, offset: 0 })).Flags[0];
  expect(opened.day).toBe("2026-05-13");
  expect(JSON.stringify(opened)).not.toContain("2026-06"); // no time left behind, also not in the evidence
  expect((await call("/supervisor/v1/_search")).Supervisor.campaign).toMatchObject({ id: "CMP-SEED-6", day: "2026-05-13" });
  as("sup-aisha");
  const now = await flags();
  expect(new Set(now.map((f) => f.campaignNumber))).toEqual(new Set(["CMP-SEED-7"]));
  expect(months(now)).toEqual(new Set(["2026-06"]));
}, 15_000);

test("only a campaign manager lists and opens campaigns, and only ones that FieldWatch runs", async () => {
  as("dist-meera");
  await expect(call("/campaign/v1/_search")).rejects.toMatchObject({ status: 403 });
  await expect(call("/campaign/v1/_open", { Campaign: { campaignNumber: "CMP-SEED-6" } })).rejects.toMatchObject({ status: 403 });
  as("cm-samuel");
  await expect(call("/campaign/v1/_open", { Campaign: {} })).rejects.toMatchObject({ code: "MISSING_FIELD" });
  await expect(call("/campaign/v1/_open", { Campaign: { campaignNumber: "CMP-SEED-5" } })).rejects.toMatchObject({ code: "NON_EXISTENT_ENTITY" });
  await call("/campaign/v1/_open", { Campaign: { campaignNumber: "CMP-SEED-6" } });
  const { Campaigns } = await call("/campaign/v1/_search"); // the same real dates from any campaign
  expect(Campaigns[0]).toMatchObject({ campaignNumber: "CMP-SEED-7", startDate: Date.parse("2026-06-10T00:00:00+05:30") });
});
