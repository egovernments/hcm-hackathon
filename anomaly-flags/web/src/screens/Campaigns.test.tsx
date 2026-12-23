import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { CampaignDetail, CampaignList, CampaignSummary, CampaignTeamDetail, Problem } from "../api/types";
import { RULES } from "../lib/explain";
import { suggested } from "../lib/actions";
import { LiveProvider } from "../live";
import { SessionProvider } from "../session";
import { fakeApi, type Reply } from "../test/fakeApi";
import { state } from "../test/fixtures";
import { Campaigns, rankTeams } from "./Campaigns";

const problem = (rule_id: string, count: number, over: Partial<Problem> = {}): Problem => ({
  rule_id,
  count,
  workers: 2,
  workers_pct: 20,
  per_1000: count / 10,
  ...over,
});
const summary = (id: string, over: Partial<CampaignSummary> = {}): CampaignSummary => ({
  id,
  name: `Campaign ${id}`,
  type: "Azithromycin",
  start: "2026-02-01",
  end: "2026-03-01",
  source: "hcm",
  teams: 2,
  workers: 10,
  deliveries: 10000,
  flags: 60,
  problems: [problem("DUPLICATE_BENEFICIARY", 50), problem("ODD_HOURS", 10)],
  not_checked: ["GEOFENCE"],
  ...over,
});
const team = (id: string, dup: number, odd: number) => ({
  id,
  name: `Team ${id}`,
  area: "District 1",
  workers: 5,
  deliveries: 100,
  flags: dup + odd,
  problems: [problem("DUPLICATE_BENEFICIARY", dup), problem("ODD_HOURS", odd)]
    .filter((p) => p.count)
    .sort((a, b) => b.count - a.count),
});

async function show(routes: Record<string, Reply>, props: { campaign?: string; team?: string } = {}) {
  window.sessionStorage.setItem(
    "niramaya.session",
    JSON.stringify({ token: "t", user: { id: "M-1", name: "M", role: "manager" } }),
  );
  fakeApi({ "GET /state": { body: state() }, ...routes });
  render(
    <SessionProvider>
      <LiveProvider pollMs={100000}>
        <Campaigns {...props} />
      </LiveProvider>
    </SessionProvider>,
  );
}
const list = (over: Partial<CampaignList> = {}): Record<string, Reply> => ({
  "GET /campaigns": {
    body: {
      campaigns: [
        summary("demo", { source: "demo", not_checked: [], end: "2026-02-01" }),
        summary("old", { start: "2025-02-01", problems: [problem("RATE", 900)] }),
        summary("new"),
      ],
      hcm_taken: "2026-12-23T18:50:52+00:00",
      hcm_error: null,
      ...over,
    } satisfies CampaignList,
  },
});

describe("campaign list", () => {
  it("keeps HCM and synthetic campaigns apart, and labels both", async () => {
    await show(list());
    const real = within(await screen.findByRole("region", { name: "HCM campaigns" }));
    const demo = within(screen.getByRole("region", { name: "Demo campaign" }));
    expect(real.getByText("HCM data")).toBeInTheDocument();
    expect(real.queryByText("Campaign demo")).toBeNull();
    expect(demo.getByText("Synthetic data")).toBeInTheDocument();
    expect(demo.queryByText("Campaign new")).toBeNull();
    // the file time is UTC; in India it was already the 24th. The end date in the file is the day after the last one.
    expect(real.getByText(/on 24 Dec 2026/)).toBeInTheDocument();
    expect(real.getByText(/1 Feb 2026 to 28 Feb 2026/)).toBeInTheDocument();
  });

  it("orders by date first and by rate on request", async () => {
    await show(list());
    const real = within(await screen.findByRole("region", { name: "HCM campaigns" }));
    const names = () => real.getAllByRole("link").map((a) => a.textContent);
    expect(names()).toEqual(["Campaign new", "Campaign old"]);
    fireEvent.change(real.getByLabelText("Order by"), { target: { value: "rate" } });
    expect(names()).toEqual(["Campaign old", "Campaign new"]);
  });

  it("says so when the totals file is damaged", async () => {
    await show(list({ campaigns: [], hcm_taken: null, hcm_error: "The HCM totals file could not be read" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("could not be read");
  });
});

describe("one campaign", () => {
  const body: CampaignDetail = {
    ...summary("new"),
    team_list: [team("T1", 1, 9), team("T2", 49, 1), team("T3", 0, 0)],
  };

  it("shows problems, what was not checked and suggested actions", async () => {
    await show({ "GET /campaigns/new": { body } }, { campaign: "new" });
    const problems = within(await screen.findByRole("region", { name: "Problems in this campaign" }));
    expect(problems.getAllByRole("listitem").map((x) => x.querySelector("b")!.textContent)).toEqual([
      "Same person twice",
      "Outside working hours",
    ]);
    expect(screen.getByText(/Not checked for this campaign/).parentElement).toHaveTextContent("out of area");
    const actions = within(screen.getByRole("region", { name: "Suggested actions" }));
    expect(actions.getByText("Training")).toBeInTheDocument();
    expect(actions.getByText("Supervision")).toBeInTheDocument();
  });

  it("ranks teams by the chosen problem", async () => {
    await show({ "GET /campaigns/new": { body } }, { campaign: "new" });
    const teams = within(await screen.findByRole("region", { name: "Teams" }));
    const names = () => teams.getAllByRole("link").map((a) => a.textContent);
    expect(names()).toEqual(["Team T2", "Team T1", "Team T3"]);
    fireEvent.change(teams.getByLabelText("Problem"), { target: { value: "ODD_HOURS" } });
    expect(names()).toEqual(["Team T1", "Team T2"]);
  });

  it("never shows a value above zero as 0", async () => {
    const tiny = [problem("RATE", 1, { workers_pct: 0, per_1000: 0 })];
    await show({ "GET /campaigns/new": { body: { ...body, problems: tiny } } }, { campaign: "new" });
    expect(await screen.findByText(/under 0.1%\), under 0.1 per 1,000/)).toBeInTheDocument();
  });

  it("shows the reason when it cannot be opened", async () => {
    await show({ "GET /campaigns/x": { status: 404, body: { detail: "Campaign not found" } } }, { campaign: "x" });
    expect(await screen.findByText(/Campaign not found/)).toBeInTheDocument();
  });

  it("shows 25 teams at a time", async () => {
    const many = Array.from({ length: 30 }, (_, i) => team(`N${i}`, i + 1, 0));
    await show({ "GET /campaigns/new": { body: { ...body, team_list: many } } }, { campaign: "new" });
    const teams = within(await screen.findByRole("region", { name: "Teams" }));
    expect(teams.getAllByRole("link")).toHaveLength(25);
    fireEvent.click(teams.getByRole("button", { name: "Show more" }));
    expect(teams.getAllByRole("link")).toHaveLength(30);
  });
});

describe("one team", () => {
  const body = (source: "demo" | "hcm"): CampaignTeamDetail => ({
    ...team("T1", 1, 0),
    campaign: { id: "c", name: "Campaign c", source },
    not_checked: [],
    worker_list: [
      {
        id: "W-01",
        deliveries: 40,
        counts: { DUPLICATE_BENEFICIARY: 1 },
        total: 1,
        flags: source === "demo" ? [{ id: 7, rule_id: "DUPLICATE_BENEFICIARY" }] : [],
      },
    ],
  });
  it("links a demo worker to the flag itself", async () => {
    await show({ "GET /campaigns/c/teams/T1": { body: body("demo") } }, { campaign: "c", team: "T1" });
    const link = await screen.findByRole("link", { name: "W-01, Same child twice: open flag" });
    expect(link).toHaveAttribute("href", "#/flags/7");
  });
  it("shows only a count for an HCM worker", async () => {
    await show({ "GET /campaigns/c/teams/T1": { body: body("hcm") } }, { campaign: "c", team: "T1" });
    const row = await screen.findByRole("row", { name: /W-01/ });
    expect(within(row).queryByRole("link")).toBeNull();
    expect(screen.getByText(/cannot be traced to a person/)).toBeInTheDocument();
  });
});

it("ranks ties by name, and has a suggestion for every rule", () => {
  expect(rankTeams([team("b", 1, 0), team("a", 1, 0)], "").map((t) => t.id)).toEqual(["a", "b"]);
  expect(RULES.filter((r) => !suggested(r))).toEqual([]);
});
