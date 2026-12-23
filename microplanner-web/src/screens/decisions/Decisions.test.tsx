import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../../api/client";
import type { Issue, Mapping, StoryEntry } from "../../api/types";
import {
  makeComparison,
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
  evidence: { bales: 24, current: { vehicle: "motorbike", trips: 12 }, proposed: { vehicle: "tricycle", trips: 2 } },
  suggested_fix: { command: "set_override", location_id: "loc_site_a1", field: "transport_mode", value: "tricycle" },
});
const must = makeIssue({ id: "iss_2", rule: "some_rule", severity: "blocking", message: "Look at this." });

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
  vi.spyOn(api, "allComparison").mockResolvedValue([
    makeComparison(),
    makeComparison({ boundary_code: "V2", location_name: "Dembe", plan_value: 600, value: 900, gap_percent: 50 }),
  ]);
  vi.spyOn(api, "withoutPastData").mockResolvedValue([]);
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

  it("compares first: what differs is shown, what agrees is folded away", async () => {
    server([transport]);
    show();
    expect(await screen.findByText(/1 of 2 villages agree with the last campaign/)).toBeInTheDocument();
    expect(screen.getByText("Dembe")).toBeInTheDocument();
    expect(screen.queryByText("Kalgoa 1")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Show the other 1 village" }));
    expect(screen.getByText("Kalgoa 1")).toBeInTheDocument();
  });

  it("asks what must be decided first, one at a time, and comes back to a skipped one", async () => {
    server([transport, must]);
    show();
    expect(await screen.findByRole("heading", { name: "some rule" })).toBeInTheDocument();
    expect(screen.getByText(/0 of 2 answered · 1 must be decided/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Decide later" }));
    expect(screen.getByRole("heading", { name: "Use a tricycle for Site Alpha 1?" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Decide later" }));
    expect(screen.getByRole("heading", { name: "some rule" })).toBeInTheDocument();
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
