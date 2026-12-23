import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../../api/client";
import {
  makeComparison,
  makeDashboard,
  makeIssue,
  makePlace,
  makePlan,
  makeStory,
  makeSummary,
} from "../../test/fixtures";
import { FinalPlan } from "./FinalPlan";

vi.mock("../plan/Buildings", () => ({
  MapCard: ({ notes }: { notes: ReadonlyMap<string, string[]> }) => <div data-testid="map">{[...notes.values()]}</div>,
}));

describe("FinalPlan", () => {
  beforeEach(() => {
    vi.spyOn(api, "plan").mockResolvedValue({
      ...makeSummary({ trips: 5, nets: 1166 }),
      status: "final",
      first: { places: {}, totals: { trips: 15, nets: 1166 } },
    });
    vi.spyOn(api, "allLocations").mockResolvedValue([makePlace()]);
    vi.spyOn(api, "issues").mockResolvedValue([]);
    vi.spyOn(api, "rates").mockResolvedValue([]);
    vi.spyOn(api, "changeLog").mockResolvedValue([]);
    vi.spyOn(api, "story").mockResolvedValue([
      makeStory({ reason: "The road is good" }),
      makeStory({ seq: 41, issue_id: "iss_3", decision: "rejected", actions: [], numbers: [] }),
    ]);
    vi.spyOn(api, "outputs").mockResolvedValue([]);
    vi.spyOn(api, "dashboard").mockResolvedValue(makeDashboard());
    vi.spyOn(api, "allComparison").mockResolvedValue([makeComparison()]);
    vi.spyOn(api, "withoutPastData").mockResolvedValue([]);
  });
  afterEach(() => {
    window.location.hash = "";
  });

  it("shows first and final totals side by side, and the reasons on the map and in the list", async () => {
    render(<FinalPlan plan={makePlan({ status: "final" })} onChange={vi.fn()} />);
    const trips = (await screen.findByRole("rowheader", { name: "trips" })).closest("tr") as HTMLElement;
    expect(
      within(trips)
        .getAllByRole("cell")
        .map((c) => c.textContent),
    ).toEqual(["15", "5", "−10"]);
    const nets = screen.getByRole("rowheader", { name: "nets" }).closest("tr") as HTMLElement;
    expect(nets).toHaveTextContent("same");
    expect(screen.getByTestId("map")).toHaveTextContent("Why: The road is good");
    expect(screen.getByText("Why: “The road is good”")).toBeInTheDocument();
    expect(screen.getByText("1 other question answered without a change of the plan.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull(); // only to read
    expect(screen.getByText(/1 of 1 villages agree with the last campaign/)).toBeInTheDocument();
  });

  it("lists what is still to check on the ground, with what the plan uses for now", async () => {
    vi.spyOn(api, "issues").mockResolvedValue([
      makeIssue({ rule: "add_booth", message: "An extra camp helps.", find_out: "Is there a safe place?" }),
      makeIssue({
        id: "iss_2",
        step: "decision",
        rule: "some_rule",
        status: "accepted",
        decided_by: "u_test",
        asked_team_at: "2026-12-23T12:00:00Z",
      }),
      makeIssue({ id: "iss_3", status: "rejected", decided_by: "u_test" }),
    ]);
    render(<FinalPlan plan={makePlan({ status: "final" })} onChange={vi.fn()} />);
    expect(await screen.findByRole("heading", { name: "Still to check on the ground" })).toBeInTheDocument();
    expect(screen.getByText("Is there a safe place?")).toBeInTheDocument();
    expect(screen.getByText("The plan uses for now: OK, I checked this")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Download the list/ })).toBeInTheDocument();
    expect(screen.queryByText("Transport")).toBeNull(); // answered
  });

  it("opens the plan again with a reason, and goes to the decisions", async () => {
    vi.spyOn(api, "reopenReview").mockResolvedValue(makePlan());
    const onChange = vi.fn().mockResolvedValue(undefined);
    render(<FinalPlan plan={makePlan({ status: "final" })} onChange={onChange} />);
    await userEvent.click(await screen.findByRole("button", { name: "Change the plan" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Why?" }), "Two villages counted again");
    await userEvent.click(screen.getByRole("button", { name: "Open the plan again" }));
    expect(api.reopenReview).toHaveBeenCalledWith("mp_test", "Two villages counted again");
    expect(window.location.hash).toBe("#/p/mp_test/decisions");
  });

  it("sends an unfinished plan to the final check", async () => {
    render(<FinalPlan plan={makePlan()} onChange={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: "Go to the final check" }));
    expect(window.location.hash).toBe("#/p/mp_test/check");
  });
});
