import { cleanup, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { CampaignDetail, CampaignSummary, Problem, ProblemDetail, Spread } from "../api/types";
import { LiveProvider } from "../live";
import { SessionProvider } from "../session";
import { fakeApi, type Reply } from "../test/fakeApi";
import { state } from "../test/fixtures";
import { Campaigns, groupByType, heat } from "./Campaigns";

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
  flagged_workers: 4,
  deliveries: 10000,
  flags: 60,
  problems: [problem("DUPLICATE_BENEFICIARY", 50), problem("ODD_HOURS", 10)],
  not_checked: ["GEOFENCE"],
  ...over,
});
const spread = (over: Partial<Spread> = {}): Spread => ({
  pattern: "spread",
  half_from: 3,
  areas: [
    { id: "District 9", name: "District 9", count: 40, deliveries: 1000, per_1000: 40, high: true },
    { id: "District 1", name: "District 1", count: 10, deliveries: 9000, per_1000: 1.1, high: false },
    { id: "District 2", name: "District 2", count: 0, deliveries: 500, per_1000: 0, high: false },
  ],
  ...over,
});
function show(routes: Record<string, Reply>, props: { campaign?: string; problem?: string } = {}) {
  window.sessionStorage.setItem(
    "niramaya.session",
    JSON.stringify({ token: "t", user: { id: "M-1", name: "M", role: "manager" } }),
  );
  fakeApi({
    "GET /state": { body: state({ user: { id: "M-1", name: "M", role: "manager" } }) },
    "GET /campaigns/new/review": { body: { available: false, reason: "ai_off", review: null } },
    ...routes,
  });
  render(
    <SessionProvider>
      <LiveProvider pollMs={100000}>
        <Campaigns {...props} />
      </LiveProvider>
    </SessionProvider>,
  );
}
const list = (campaigns: CampaignSummary[]) => ({
  "GET /campaigns": { body: { campaigns, hcm_taken: null, hcm_error: null } },
});

describe("disease groups", () => {
  it("puts campaigns of one disease together under one colour, without a disease column", async () => {
    show(
      list([
        summary("a1", { start: "2026-05-01" }),
        summary("n1", { type: "Bed nets", start: "2026-04-01" }),
        summary("a2", { start: "2026-01-01" }),
        summary("x1", { type: "Something new", start: "2025-01-01" }),
      ]),
    );
    const table = await screen.findByRole("table", { name: "HCM campaigns" });
    const groups = [...table.querySelectorAll("tbody")];
    expect(groups.map((g) => g.className)).toEqual(["disease azithromycin", "disease nets", "disease other"]);
    expect(groups[0]).toHaveTextContent("Azithromycin 2 campaigns");
    expect(within(groups[0]!).getByRole("link", { name: "Campaign a2" })).toBeInTheDocument();
    expect(within(table).queryByRole("columnheader", { name: /disease|type/i })).toBeNull();
  });

  it("keeps the chosen order inside and between groups", () => {
    const rows = [summary("1"), summary("2", { type: "Bed nets" }), summary("3")];
    expect(groupByType(rows).map(([t, c]) => [t, c.map((x) => x.id)])).toEqual([
      ["Azithromycin", ["1", "3"]],
      ["Bed nets", ["2"]],
    ]);
  });

  it("uses the same limits as the colour key", () => {
    expect([0, 0.99, 1, 4.99, 5, 19.99, 20, 66].map(heat)).toEqual([0, 0, 1, 1, 2, 2, 3, 3]);
  });

  it("sums only HCM campaigns in the tiles and links a cell to its problem", async () => {
    const old = summary("old", { problems: [problem("RATE", 900)] });
    show(list([summary("demo", { source: "demo" }), old, summary("new")]));
    expect((await screen.findByText("Deliveries checked")).parentElement).toHaveTextContent(
      "20,0002 campaigns from HCM",
    );
    expect(screen.getByText("Workers with a flag", { selector: ".d" }).parentElement).toHaveTextContent("40%");
    expect(screen.getByText("Flags waiting in running campaigns").parentElement).toHaveTextContent("2Open today");
    expect(screen.getByRole("link", { name: /Campaign old, Too many in one minute: 90 per 1,000/ })).toHaveAttribute(
      "href",
      "#/campaigns/old/problem/RATE",
    );
    expect(screen.getByText(/Too many in one minute stands out in Campaign old/)).toBeInTheDocument();
  });
});

it("shows for each problem where it sits, bars by district and the kind of action", async () => {
  const c = summary("new");
  const body: CampaignDetail = {
    ...c,
    problems: [
      { ...c.problems[0]!, ...spread() },
      { ...problem("RATE", 1, { workers_pct: 0, per_1000: 0 }), ...spread({ pattern: "too_few" }) },
    ],
    team_list: [],
    teams_hidden: 0,
  };
  show({ "GET /campaigns/new": { body } }, { campaign: "new" });
  const card = within(await screen.findByRole("region", { name: "Problems in this campaign" }));
  const [, first, second] = card.getAllByRole("row");
  expect(first).toHaveTextContent("Spread out1 district well above average");
  expect(within(first!).getByRole("img")).toHaveAccessibleName("Same person twice: 3 districts, 1 well above average");
  expect(second).toHaveTextContent("Too few to tell");
  expect(second).toHaveTextContent("under 0.1 per 1,000");
  expect(second).toHaveTextContent("under 0.1%");
  expect(card.getAllByText("Training")).toHaveLength(2);
});

describe("one problem", () => {
  const detail: ProblemDetail = {
    ...spread(),
    campaign: { id: "r2", name: "Campaign, round 2", type: "Azithromycin", source: "hcm" },
    rule_id: "DUPLICATE_BENEFICIARY",
    count: 50,
    workers: 10,
    flagged_workers: 4,
    deliveries: 10500,
    per_1000: 4.8,
    top_teams: [{ id: "T1", name: "Team 1", count: 30, deliveries: 100, per_1000: 300 }],
    teams_hit: 12,
    top_workers: [{ id: "Worker 4", count: 25, deliveries: 90 }],
    rounds: [
      { id: "r1", name: "Round 1", start: "2025-01-01", count: 6, per_1000: 0.6 },
      { id: "r2", name: "Round 2", start: "2025-06-01", count: 50, per_1000: 4.8 },
    ],
  };
  const open = (over: Partial<ProblemDetail> = {}) =>
    show(
      { "GET /campaigns/r2/problems/DUPLICATE_BENEFICIARY": { body: { ...detail, ...over } } },
      { campaign: "r2", problem: "DUPLICATE_BENEFICIARY" },
    );
  const sits = () => screen.findByRole("region", { name: "Where it likely sits" });

  it("shows districts, rounds, teams and where it sits", async () => {
    open();
    const areas = within(await screen.findByRole("list", { name: /by district/ })).getAllByRole("listitem");
    expect(areas.map((x) => x.textContent)).toEqual(["District 940", "District 11.1", "District 20"]);
    expect(areas.map((x) => x.querySelector("i")!.className)).toEqual(["high", "", ""]);
    expect(await sits()).toHaveTextContent("4 of 10");
    expect(await sits()).toHaveTextContent("1 of 3");
    expect(await sits()).toHaveTextContent("0.6 to 4.8 per 1,000");
    expect(screen.getByRole("link", { name: "Team 1" })).toHaveAttribute("href", "#/campaigns/r2/T1");
    expect(screen.getByRole("region", { name: "Suggested action" })).toHaveTextContent("Training");
  });

  it("says that HCM flags are unreviewed only on an HCM campaign", async () => {
    open();
    const advice = () => screen.findByRole("region", { name: "Suggested action" });
    expect(await advice()).toHaveTextContent("No one has reviewed HCM flags");
    cleanup();
    open({ campaign: { ...detail.campaign, source: "demo" } });
    expect(await advice()).toHaveTextContent("Open the flags and find out the cause before you act");
    expect(await advice()).not.toHaveTextContent("HCM");
  });

  it("does not claim a pattern from a handful of flags", async () => {
    open({ pattern: "too_few", rounds: [], count: 2 });
    for (const text of ["Too few to tell", "Cannot tell", "No other round"])
      expect(await sits()).toHaveTextContent(text);
  });

  it.each([
    ["few_workers", "A few workers", "Half the flags come from 3 workers. Speak to them first"],
    ["most_workers", "Most workers", "40% of workers have this. Look at the process"],
    ["few_areas", "A few districts", "Start with District 9."],
  ] as const)("says what to do first for %s", async (pattern, title, next) => {
    open({ pattern });
    expect(await sits()).toHaveTextContent(title);
    expect(await sits()).toHaveTextContent(next);
  });

  it("shows a small HCM count as few, and no worker", async () => {
    open({
      count: null,
      per_1000: null,
      flagged_workers: null,
      half_from: null,
      top_teams: [],
      top_workers: [],
      pattern: "too_few",
    });
    expect(await sits()).toHaveTextContent("fewer than 5 of 10");
    expect(document.body).toHaveTextContent("fewer than 5 flags");
    expect(document.body).toHaveTextContent("No single worker is shown");
    expect(screen.queryByRole("region", { name: "Workers with most flags" })).toBeNull();
    expect(document.body).not.toHaveTextContent(/null|NaN/);
  });

  it("still lists workers of the simulated campaign", async () => {
    open({ campaign: { ...detail.campaign, source: "demo" } });
    expect(await screen.findByRole("region", { name: "Workers with most flags" })).toHaveTextContent("Worker 4");
  });

  it("says so when there is nothing", async () => {
    open({ count: 0, areas: [], top_teams: [], top_workers: [], rounds: [] });
    expect(await screen.findByText("No flags of this kind")).toBeInTheDocument();
  });
});
