import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, ApiError } from "../../api/client";
import type { Buildings, Issue, Mapping } from "../../api/types";
import { makeDashboard, makeIssue, makePlace, makePlan, makePreview, makeSummary } from "../../test/fixtures";
import { Suggestions } from "./Suggestions";

vi.mock("../plan/PlanMap", () => ({
  PlanMap: () => <div data-testid="map" />,
  Swatch: () => null,
  STATUS_COLOUR: {},
  STATUS_WORDS: {},
}));

const siteA = makePlace({ id: "s1", level: "site", name: "Site Alpha 1", latitude: 9.1, longitude: 15.1 });
const siteB = makePlace({ id: "s2", level: "site", name: "Site Beta 1", latitude: 9.3, longitude: 15.3 });
const dembe = makePlace({ id: "v2", name: "Dembe", served_by_id: "s1", latitude: 9.2, longitude: 15.2 });
const closer = makeIssue({
  id: "iss_closer",
  rule: "closer_site",
  location_id: "v2",
  find_out: "Is there a good road?",
  evidence: { reach_km: 3, people_in_reach: 0, people_in_reach_then: 600 },
  suggested_fix: { command: "move_settlement", location_id: "v2", served_by_id: "s2" },
});
const missed = makeIssue({ id: "iss_missed", rule: "missed_settlement", message: "42 buildings are in no village." });
const forNow = makeIssue({
  id: "iss_people",
  rule: "source_gap_golden",
  step: "decision",
  location_id: "v2",
  status: "rejected",
  decided_by: "u_test",
  asked_team_at: "2026-12-23T12:00:00Z",
  evidence: { ours: 600, baseline: { source: "hcm_golden_set", year: 2025, value: 900 } },
  suggested_fix: { command: "set_override", location_id: "v2", field: "population", value: 900 },
});

function server(issues: Issue[], status: "issue_review" | "final" = "issue_review") {
  const state = { issues };
  const change = (id: string, to: Partial<Issue>) => {
    state.issues = state.issues.map((i) => (i.id === id ? { ...i, ...to } : i));
    return state.issues.find((i) => i.id === id) as Issue;
  };
  vi.spyOn(api, "plan").mockResolvedValue({ ...makeSummary({ trips: 15 }), status });
  vi.spyOn(api, "dashboard").mockResolvedValue(makeDashboard());
  vi.spyOn(api, "allLocations").mockResolvedValue([siteA, siteB, dembe]);
  vi.spyOn(api, "issues").mockImplementation(async () => state.issues);
  vi.spyOn(api, "rates").mockResolvedValue([]);
  vi.spyOn(api, "mapping").mockResolvedValue({ fields: [] } as unknown as Mapping);
  vi.spyOn(api, "story").mockResolvedValue([]);
  vi.spyOn(api, "outlines").mockResolvedValue([]);
  vi.spyOn(api, "buildings").mockResolvedValue({
    is_on: false,
    dataset: null,
    counts: {},
    villages_without_buildings: [],
  } as unknown as Buildings);
  vi.spyOn(api, "previewDecision").mockResolvedValue(makePreview());
  vi.spyOn(api, "decideIssue").mockImplementation(async (_plan, id) =>
    change(id, { status: "accepted", decided_by: "u_test", asked_team_at: null }),
  );
  vi.spyOn(api, "askTeam").mockImplementation(async (_plan, ids) => {
    ids.forEach((id) => change(id, { asked_team_at: "2026-12-23T12:00:00Z" }));
    return { asked: ids.length };
  });
  vi.spyOn(api, "teamIsDone").mockImplementation(async (_plan, id) => change(id, { asked_team_at: null }));
  vi.spyOn(api, "undoDecision").mockImplementation(async (_plan, id) =>
    change(id, { status: "open", asked_team_at: null }),
  );
}

const show = (status: "issue_review" | "final" = "issue_review") =>
  render(<Suggestions plan={makePlan({ status })} onChange={vi.fn().mockResolvedValue(undefined)} />);
const section = (name: string) => within(screen.getByRole("region", { name }));

describe("Suggestions", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => {
    window.location.hash = "";
  });

  it("lists what is to check with the map of the first one, and says the plan is complete without it", async () => {
    server([closer, missed]);
    show();
    expect(await screen.findByRole("heading", { name: "2 suggestions to check on the ground" })).toBeInTheDocument();
    expect(screen.getByText("Your plan is complete without them")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Let Site Beta 1 serve Dembe?" })).toBeInTheDocument();
    expect(screen.getByTestId("map")).toBeInTheDocument();
    expect(screen.getByText("Is there a good road?")).toBeInTheDocument();
  });

  it("asks the team, then takes the answer", async () => {
    server([closer]);
    show();
    await userEvent.click(await screen.findByRole("button", { name: "Ask the team to check it" }));
    expect(api.askTeam).toHaveBeenCalledWith("mp_test", ["iss_closer"]);
    expect(await screen.findByText("With the team: 1")).toBeInTheDocument();
    expect(section("With the team").getByRole("button")).toHaveTextContent("Let Site Beta 1 serve Dembe?");
    expect(screen.queryByRole("button", { name: "Ask the team to check it" })).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Yes, use Site Beta 1" }));
    expect(api.decideIssue).toHaveBeenCalledWith("mp_test", "iss_closer", "accepted", undefined);
    expect(await screen.findByRole("heading", { name: "No suggestion is open ✓" })).toBeInTheDocument();
    expect(screen.getByText("Confirmed: 1")).toBeInTheDocument();
  });

  it("asks the team about all new ones at once, and gives the list", async () => {
    server([closer, missed]);
    vi.spyOn(api, "downloadFieldChecks").mockResolvedValue("to_check_mp_test.xlsx");
    show();
    await userEvent.click(await screen.findByRole("button", { name: "Ask the team about the 2 new ones" }));
    expect(api.askTeam).toHaveBeenCalledWith("mp_test", ["iss_closer", "iss_missed"]);
    await userEvent.click(await screen.findByRole("button", { name: /Download the list/ }));
    expect(await screen.findByText("Saved to_check_mp_test.xlsx")).toBeInTheDocument();
  });

  it("takes one off the list of the team", async () => {
    server([{ ...closer, asked_team_at: "2026-12-23T12:00:00Z" }]);
    show();
    await userEvent.click(await screen.findByRole("button", { name: "Take it off the team’s list" }));
    expect(api.teamIsDone).toHaveBeenCalledWith("mp_test", "iss_closer");
    expect(await screen.findByText("New: 1")).toBeInTheDocument();
  });

  it("asks what the team found about an answer that was only for now", async () => {
    server([forNow]);
    show();
    expect(await screen.findByText("Keep 600")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "It is right, keep it" }));
    expect(api.teamIsDone).toHaveBeenCalledWith("mp_test", "iss_people");
    expect(await screen.findByRole("heading", { name: "No suggestion is open ✓" })).toBeInTheDocument();
  });

  it("goes back to the question when the team found something else", async () => {
    server([forNow]);
    show();
    await userEvent.click(await screen.findByRole("button", { name: "It is something else: answer again" }));
    expect(api.undoDecision).toHaveBeenCalledWith("mp_test", "iss_people");
    expect(window.location.hash).toBe("#/p/mp_test/decisions");
  });

  it("stays when the server refuses", async () => {
    server([forNow]);
    vi.spyOn(api, "undoDecision").mockRejectedValue(new ApiError(409, "it was changed again since"));
    show();
    await userEvent.click(await screen.findByRole("button", { name: "It is something else: answer again" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("it was changed again since");
    expect(window.location.hash).toBe("");
  });

  it("only shows the list of a final plan", async () => {
    server([closer], "final");
    show("final");
    expect(await screen.findByText(/This plan is final/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Download the list/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Yes, use Site Beta 1" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Ask the team to check it" })).toBeNull();
  });
});
