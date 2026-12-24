import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../../api/client";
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
import { Decisions } from "./Decisions";

vi.mock("../plan/PlanMap", () => ({ PlanMap: () => null }));

const site = makePlace({ id: "loc_site_a1", level: "site", name: "Site Alpha 1", served_by_id: null });
const transport = makeIssue({
  step: "decision",
  evidence: { bales: 24, current: { vehicle: "motorbike", trips: 12 }, proposed: { vehicle: "tricycle", trips: 2 } },
  suggested_fix: { command: "set_override", location_id: "loc_site_a1", field: "transport_mode", value: "tricycle" },
});
const must = makeIssue({
  id: "iss_2",
  rule: "some_rule",
  step: "decision",
  severity: "blocking",
  message: "Look at this.",
});

/** A server with one plan: answering and undoing change what it returns next. */
function server(issues: Issue[], options: { status?: "issue_review" | "final"; current?: boolean } = {}) {
  const state = { issues, trips: 15, story: [] as StoryEntry[] };
  const answer = (id: string, change: Partial<Issue>) => {
    state.issues = state.issues.map((i) => (i.id === id ? { ...i, ...change } : i));
    return state.issues.find((i) => i.id === id) as Issue;
  };
  vi.spyOn(api, "plan").mockImplementation(async () => ({
    ...makeSummary({ trips: state.trips }),
    status: options.status ?? "issue_review",
    is_current: options.current ?? true,
  }));
  vi.spyOn(api, "dashboard").mockResolvedValue(makeDashboard());
  vi.spyOn(api, "allLocations").mockResolvedValue([site]);
  vi.spyOn(api, "issues").mockImplementation(async () => state.issues);
  vi.spyOn(api, "rates").mockResolvedValue([]);
  vi.spyOn(api, "mapping").mockResolvedValue({ fields: [] } as unknown as Mapping);
  vi.spyOn(api, "story").mockImplementation(async () => state.story);
  vi.spyOn(api, "outlines").mockResolvedValue([]);
  vi.spyOn(api, "buildings").mockResolvedValue({ is_on: false } as Buildings);
  vi.spyOn(api, "previewDecision").mockResolvedValue(makePreview());
  vi.spyOn(api, "decideIssue").mockImplementation(async (_plan, id) => {
    state.trips = 5;
    state.story = [makeStory({ issue_id: id })];
    return answer(id, { status: "accepted", decided_by: "u_test" });
  });
  vi.spyOn(api, "undoDecision").mockImplementation(async (_plan, id) => {
    state.trips = 15;
    state.story = [];
    return answer(id, { status: "open", decided_by: null });
  });
}

const show = (status: "issue_review" | "final" = "issue_review") => {
  const onChange = vi.fn().mockResolvedValue(undefined);
  render(<Decisions plan={makePlan({ status })} onChange={onChange} />);
  return onChange;
};

describe("Decisions", () => {
  beforeEach(() => vi.clearAllMocks());

  it("asks what must be decided first, one at a time, and comes back to a skipped one", async () => {
    server([transport, must]);
    show();
    expect(await screen.findByRole("heading", { name: "some rule" })).toBeInTheDocument();
    expect(screen.getByText(/0 of 2 answered · 1 must be decided/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Skip it for now" }));
    expect(screen.getByRole("heading", { name: "Use a tricycle for Site Alpha 1?" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Skip it for now" }));
    expect(screen.getByRole("heading", { name: "some rule" })).toBeInTheDocument();
  });

  it("leaves the suggestions to their own step, and goes on to the final check", async () => {
    server([must, makeIssue({ id: "iss_3", rule: "closer_site", step: "suggestion" })]);
    show();
    expect(await screen.findByRole("heading", { name: "1 question for you" })).toBeInTheDocument();
    expect(screen.getByText(/cannot become final before you answer it/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Next: final check" }));
    expect(window.location.hash).toBe("#/p/mp_test/check");
    window.location.hash = "";
  });

  it("goes on with an answer for now while the team checks it", async () => {
    server([transport]);
    show();
    await userEvent.click(await screen.findByRole("button", { name: "Refer to the field team" }));
    await userEvent.click(screen.getByRole("button", { name: "For now: Yes, use a tricycle" }));
    expect(api.decideIssue).toHaveBeenCalledWith("mp_test", "iss_1", "accepted", { askTeam: true });
    expect(await screen.findByText(/The team is asked to check it/)).toBeInTheDocument();
  });

  it("shows what an answer changed at once, and takes it back", async () => {
    server([transport]);
    const onChange = show();
    await userEvent.click(await screen.findByRole("button", { name: "Yes, use a tricycle" }));

    const saved = await screen.findByText("Saved: yes.");
    const note = saved.closest("[role=status]") as HTMLElement;
    expect(note).toHaveTextContent("trips: 15 → 5");
    expect(screen.getByRole("heading", { name: "Every question is answered ✓" })).toBeInTheDocument();
    expect(screen.getByText("Site Alpha 1: trips 12 → 2")).toBeInTheDocument();
    expect(onChange).toHaveBeenCalled();

    await userEvent.click(within(note).getByRole("button", { name: "Undo" }));
    expect(api.undoDecision).toHaveBeenCalledWith("mp_test", "iss_1");
    expect(await screen.findByText("Taken back. The question is open again.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Use a tricycle for Site Alpha 1?" })).toBeInTheDocument();
  });

  it("only shows a plan that is final or older than its files", async () => {
    server([transport], { status: "final" });
    show("final");
    expect(await screen.findByText(/This plan is final/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Yes, use a tricycle" })).toBeNull();
    expect(screen.queryByText("Change something yourself")).toBeNull();
  });

  it("asks to make the plan again when the files changed", async () => {
    server([transport], { current: false });
    show();
    expect(await screen.findByRole("button", { name: "Make it again" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Yes, use a tricycle" })).toBeNull();
  });
});
