import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, ApiError } from "../../api/client";
import type { Buildings, Issue, Mapping, StoryEntry } from "../../api/types";
import {
  makeDashboard,
  makeIssue,
  makePlace,
  makePlan,
  makePreview,
  makeStory,
  makeSummary,
} from "../../test/fixtures";
import { Review } from "./Review";

vi.mock("../plan/PlanMap", () => ({
  PlanMap: () => <div data-testid="map" />,
  Swatch: () => null,
  STATUS_COLOUR: {},
  STATUS_WORDS: {},
}));

const siteA = makePlace({ id: "s1", level: "site", name: "Site Alpha 1", latitude: 9.1, longitude: 15.1 });
const siteB = makePlace({ id: "s2", level: "site", name: "Site Beta 1", latitude: 9.3, longitude: 15.3 });
const dembe = makePlace({ id: "v2", name: "Dembe", served_by_id: "s1", latitude: 9.2, longitude: 15.2 });
const kalgoa = makePlace({ id: "v1", name: "Kalgoa 1", served_by_id: "s1" });

const gap = (id: string, place: string, ours: number, value: number, more: Partial<Issue> = {}) =>
  makeIssue({
    id,
    rule: "source_gap_golden",
    step: "decision",
    location_id: place,
    evidence: { ours, gap_percent: 50, baseline: { source: "hcm_golden_set", year: 2025, value } },
    suggested_fix: { command: "set_override", location_id: place, field: "population", value },
    ...more,
  });
const gaps = [gap("g1", "v1", 400, 600), gap("g2", "v2", 600, 900)];
const must = makeIssue({
  id: "iss_must",
  rule: "some_rule",
  step: "decision",
  severity: "blocking",
  message: "Look at this.",
});
const closer = makeIssue({
  id: "iss_closer",
  rule: "closer_site",
  location_id: "v2",
  find_out: "Is there a good road?",
  evidence: { reach_km: 3, people_in_reach: 0, people_in_reach_then: 600 },
  suggested_fix: { command: "move_settlement", location_id: "v2", served_by_id: "s2" },
});
const houses = ["m1", "m2"].map((id) =>
  makeIssue({ id, rule: "missed_settlement", location_id: null, message: `Buildings ${id} are in no village.` }),
);

/** A server with one plan: answering, asking the team and undoing change what it returns next. */
function server(issues: Issue[], options: { status?: "issue_review" | "final"; current?: boolean } = {}) {
  const state = { issues, trips: 15, story: [] as StoryEntry[] };
  const change = (id: string, to: Partial<Issue>) => {
    state.issues = state.issues.map((i) => (i.id === id ? { ...i, ...to } : i));
    return state.issues.find((i) => i.id === id) as Issue;
  };
  const answer = (id: string, status: Issue["status"], asked = false) => {
    state.trips = 5;
    state.story = [...state.story, makeStory({ seq: 40 + state.story.length, issue_id: id })];
    return change(id, { status, decided_by: "u_test", asked_team_at: asked ? "2026-12-23T12:00:00Z" : null });
  };
  vi.spyOn(api, "plan").mockImplementation(async () => ({
    ...makeSummary({ trips: state.trips }),
    status: options.status ?? "issue_review",
    is_current: options.current ?? true,
  }));
  vi.spyOn(api, "dashboard").mockResolvedValue(makeDashboard());
  vi.spyOn(api, "allLocations").mockResolvedValue([siteA, siteB, dembe, kalgoa]);
  vi.spyOn(api, "issues").mockImplementation(async () => state.issues);
  vi.spyOn(api, "rates").mockResolvedValue([]);
  vi.spyOn(api, "mapping").mockResolvedValue({ fields: [] } as unknown as Mapping);
  vi.spyOn(api, "story").mockImplementation(async () => state.story);
  vi.spyOn(api, "outlines").mockResolvedValue([]);
  vi.spyOn(api, "buildings").mockResolvedValue({ is_on: false } as Buildings);
  vi.spyOn(api, "previewDecision").mockResolvedValue(makePreview());
  vi.spyOn(api, "decideIssue").mockImplementation(async (_plan, id, decision, body) =>
    answer(id, decision, body?.askTeam),
  );
  vi.spyOn(api, "decideAll").mockImplementation(async (_plan, rule, decision) => {
    const open = state.issues.filter((i) => i.rule === rule && i.status === "open");
    open.forEach((i) => answer(i.id, decision));
    return { decided: open.length };
  });
  vi.spyOn(api, "askTeam").mockImplementation(async (_plan, ids) => {
    ids.forEach((id) => change(id, { asked_team_at: "2026-12-23T12:00:00Z" }));
    return { asked: ids.length };
  });
  vi.spyOn(api, "teamIsDone").mockImplementation(async (_plan, id) => change(id, { asked_team_at: null }));
  vi.spyOn(api, "undoDecision").mockImplementation(async (_plan, id) => {
    state.story = state.story.filter((e) => e.issue_id !== id);
    return change(id, { status: "open", decided_by: null, asked_team_at: null });
  });
}

const show = (status: "issue_review" | "final" = "issue_review") => {
  const onChange = vi.fn().mockResolvedValue(undefined);
  render(<Review plan={makePlan({ status })} onChange={onChange} />);
  return onChange;
};
const topics = () => within(screen.getByRole("navigation", { name: "Topics" }));
const click = async (name: string | RegExp) => userEvent.click(await screen.findByRole("button", { name }));

describe("Review", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => {
    window.location.hash = "";
  });

  it("gathers the questions into topics, what stops the plan first", async () => {
    server([...gaps, closer, must]);
    show();
    expect(await screen.findByRole("heading", { name: "3 topics to look at" })).toBeInTheDocument();
    expect(screen.getByText(/4 questions in 3 topics. 1 topic must be answered/)).toBeInTheDocument();
    expect(
      topics()
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["some ruleMust", "2 villages differ from the last campaign", "A village is closer to another site"]);
  });

  it("answers one village with a click on its number, and takes it back", async () => {
    server(gaps);
    const onChange = show();
    await click("Kalgoa 1: use 600 from the last campaign");
    expect(api.decideIssue).toHaveBeenCalledWith("mp_test", "g1", "accepted", undefined);
    expect(await screen.findByText("trips:", { exact: false })).toHaveTextContent("trips: 15 → 5");
    expect(topics().getByText("1 of 2")).toBeInTheDocument();
    expect(onChange).toHaveBeenCalled();

    await userEvent.click(within(screen.getByRole("status")).getByRole("button", { name: "Undo" }));
    expect(api.undoDecision).toHaveBeenCalledWith("mp_test", "g1");
    expect(await screen.findByText("Taken back. The question is open again.")).toBeInTheDocument();
    expect(topics().queryByText("1 of 2")).toBeNull();
  });

  it("answers a whole topic after asking once more, then leads to the next one", async () => {
    server([...gaps, closer]);
    show();
    await click("Yes to all 2");
    expect(api.decideAll).not.toHaveBeenCalled();
    await click("Yes to all 2");
    expect(api.decideAll).toHaveBeenCalledWith("mp_test", "source_gap_golden", "accepted", undefined);
    expect(await screen.findByText("This topic is done.")).toBeInTheDocument();
    await click("Next: A village is closer to another site");
    expect(screen.getByRole("heading", { name: "Let Site Beta 1 serve Dembe?" })).toBeInTheDocument();
  });

  it("opens one question of a topic with what the answer changes, and goes back to the list", async () => {
    server(gaps);
    show();
    await click("Look closer: Dembe");
    expect(screen.getByRole("heading", { name: "How many people live in Dembe?" })).toBeInTheDocument();
    expect(await screen.findByText("If you say yes")).toBeInTheDocument();
    await click(/All 2 questions of this topic/);
    expect(screen.getByRole("columnheader", { name: "My file" })).toBeInTheDocument();
  });

  it("goes on with an answer for now while the team checks it, then takes what they found", async () => {
    server([gaps[0] as Issue]);
    show();
    await click("Ask the field team");
    await click("For now: Keep 400");
    expect(api.decideIssue).toHaveBeenCalledWith("mp_test", "g1", "rejected", { askTeam: true });
    expect(await screen.findByRole("region", { name: "For the field team" })).toHaveTextContent("With the team");
    await click("It is right, keep it");
    expect(api.teamIsDone).toHaveBeenCalledWith("mp_test", "g1");
    expect(await screen.findByRole("heading", { name: "Everything is reviewed" })).toBeInTheDocument();
  });

  it("asks an answer for now again at the desk when the team found something else", async () => {
    server([
      gap("g1", "v1", 400, 600, { status: "rejected", decided_by: "u_test", asked_team_at: "2026-12-23T12:00:00Z" }),
    ]);
    show();
    await click("It is something else: answer again");
    expect(api.undoDecision).toHaveBeenCalledWith("mp_test", "g1");
    expect(await screen.findByRole("button", { name: "Use 600" })).toBeInTheDocument();
  });

  it("stays when the server refuses", async () => {
    server(gaps);
    vi.spyOn(api, "decideIssue").mockRejectedValue(new ApiError(409, "it was changed again since"));
    show();
    await click("Kalgoa 1: use 600 from the last campaign");
    expect(await screen.findByRole("alert")).toHaveTextContent("it was changed again since");
    expect(topics().queryByText("1 of 2")).toBeNull();
  });

  it("asks the field team about a whole topic, or one question, without changing the plan", async () => {
    server([...houses, closer]);
    show();
    await screen.findByRole("heading", { name: "2 topics to look at" });
    await userEvent.click(topics().getByRole("button", { name: "2 groups of houses are in no village" }));
    await click("Ask the field team about all 2");
    expect(api.askTeam).toHaveBeenCalledWith("mp_test", ["m1", "m2"]);
    expect(await screen.findByText(/2 questions now with the field team/)).toBeInTheDocument();

    await userEvent.click(topics().getByRole("button", { name: "A village is closer to another site" }));
    expect(screen.getByText("Is there a good road?")).toBeInTheDocument();
    expect(screen.getByTestId("map")).toBeInTheDocument();
    await click("Ask the field team");
    await click("Take it off the team’s list");
    expect(api.teamIsDone).toHaveBeenCalledWith("mp_test", "iss_closer");
  });

  it("goes on to finish with topics still open", async () => {
    server([closer]);
    show();
    await click("Finish the plan");
    expect(window.location.hash).toBe("#/p/mp_test/finish");
  });

  it("only shows a plan that is final", async () => {
    server(gaps, { status: "final" });
    show("final");
    expect(await screen.findByText(/This plan is final/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Kalgoa 1: use 600 from the last campaign" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Yes to all 2" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Change something else/ })).toBeNull();
  });

  it("asks to make the plan again when the files changed", async () => {
    server([closer], { current: false });
    show();
    expect(await screen.findByRole("button", { name: "Make it again" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Ask the field team" })).toBeNull();
  });
});
