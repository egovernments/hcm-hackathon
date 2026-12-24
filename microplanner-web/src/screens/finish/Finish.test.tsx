import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../../api/client";
import {
  makeCheck,
  makeComparison,
  makeDashboard,
  makeIssue,
  makePlace,
  makePlan,
  makeStory,
  makeSummary,
} from "../../test/fixtures";
import { Finish } from "./Finish";

vi.mock("../plan/Buildings", () => ({
  MapCard: ({ notes }: { notes: ReadonlyMap<string, string[]> }) => <div data-testid="map">{[...notes.values()]}</div>,
}));

const site = makePlace({
  id: "loc_site_a1",
  level: "site",
  name: "Site Alpha 1",
  served_by_id: null,
  values: { population: 900, nets: 450, bales: 9, trips: 1, teams: 1, agents: 2, days: 2, transport_mode: "tricycle" },
});
const village = makePlace({ values: { population: 900, nets: 450 } });
const failed = makeCheck({ check_name: "no_blocking_issues", passed: false, failures: ["Tikem Sud is missing"] });
const click = async (name: string | RegExp) => userEvent.click(await screen.findByRole("button", { name }));
const openTab = async (name: string) => userEvent.click(await screen.findByRole("tab", { name }));

function show(status: "issue_review" | "final") {
  const onChange = vi.fn().mockResolvedValue(undefined);
  render(<Finish plan={makePlan({ status })} onChange={onChange} />);
  return onChange;
}

describe("Finish", () => {
  beforeEach(() => {
    vi.spyOn(api, "plan").mockResolvedValue({
      ...makeSummary({ trips: 5, nets: 1166, population: 2331 }),
      first: { places: {}, totals: { trips: 15, nets: 1166, population: 2331 } },
    });
    vi.spyOn(api, "allLocations").mockResolvedValue([site, village]);
    vi.spyOn(api, "issues").mockResolvedValue([]);
    vi.spyOn(api, "rates").mockResolvedValue([]);
    vi.spyOn(api, "changeLog").mockResolvedValue([]);
    vi.spyOn(api, "story").mockResolvedValue([
      makeStory({ reason: "The road is good" }),
      makeStory({ seq: 41, issue_id: "iss_3", decision: "rejected", actions: [], numbers: [] }),
    ]);
    vi.spyOn(api, "outputs").mockResolvedValue([]);
    vi.spyOn(api, "checks").mockResolvedValue([]);
    vi.spyOn(api, "dashboard").mockResolvedValue(makeDashboard());
    vi.spyOn(api, "allComparison").mockResolvedValue([makeComparison()]);
    vi.spyOn(api, "withoutPastData").mockResolvedValue([]);
    vi.spyOn(api, "timing").mockResolvedValue({ started_at: null, final_at: null, minutes: null });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    window.location.hash = "";
  });

  it("says what the plan is and that open topics do not stop it", async () => {
    vi.spyOn(api, "issues").mockResolvedValue([makeIssue()]);
    show("issue_review");
    expect(await screen.findByRole("heading", { name: "Ready to finish" })).toBeInTheDocument();
    expect(screen.getByText(/1,166 nets for 2,331 people/)).toHaveTextContent("1 topic still open in Review.");
    expect(screen.queryByText("Send the targets to HCM")).toBeNull();
    await click("Compare scenarios before finalising");
    expect(window.location.hash).toBe("#/p/mp_test/try?from=finish");
  });

  it("makes the plan final", async () => {
    const finalise = vi
      .spyOn(api, "finalise")
      .mockResolvedValue({ status: "final", checks: [makeCheck()], outputs: [] });
    const onChange = show("issue_review");
    await click("Make the plan final");
    expect(finalise).toHaveBeenCalledWith("mp_test");
    expect(onChange).toHaveBeenCalled();
    expect(await screen.findByText(/1 of 1 check passed/)).toBeInTheDocument();
  });

  it("says what did not pass and leads to the page that puts it right", async () => {
    vi.spyOn(api, "finalise").mockResolvedValue({ status: "issue_review", checks: [makeCheck(), failed], outputs: [] });
    show("issue_review");
    await click("Make the plan final");
    expect(await screen.findByRole("heading", { name: "1 check did not pass" })).toBeInTheDocument();
    expect(screen.getByText("Tikem Sud is missing")).toBeInTheDocument();
    await click("Put it right in “Review”");
    expect(window.location.hash).toBe("#/p/mp_test/review");
  });

  it("does not show the checks of an earlier version as those of this plan", async () => {
    vi.spyOn(api, "checks").mockResolvedValue([makeCheck()]);
    show("issue_review");
    expect(await screen.findByText(/for an earlier version/)).toBeInTheDocument();
    await click("See the checks");
    expect(screen.queryByText("✓ Passed")).toBeNull();
  });

  it("offers HCM, the files and the printout first once the plan is final", async () => {
    vi.spyOn(api, "checks").mockResolvedValue([makeCheck()]);
    show("final");
    expect(await screen.findByRole("heading", { name: "Your plan is final" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Send the targets to HCM" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Print / PDF" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Make the plan final" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Compare scenarios before finalising" })).toBeNull();
  });

  it("shows the first plan next to now, and why it changed", async () => {
    show("final");
    const trips = (await screen.findByRole("rowheader", { name: "trips" })).closest("tr") as HTMLElement;
    expect(
      within(trips)
        .getAllByRole("cell")
        .map((c) => c.textContent),
    ).toEqual(["15", "5", "−10"]);
    expect(screen.getByText(/1 of 1 villages agree with the last campaign/)).toBeInTheDocument();
    await openTab("What changed");
    expect(screen.getByText("Why: “The road is good”")).toBeInTheDocument();
    expect(screen.getByText("1 other question answered without a change of the plan.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull(); // only to read
    await openTab("Map");
    expect(screen.getByTestId("map")).toHaveTextContent("Why: The road is good");
  });

  it("has a sheet for each site", async () => {
    show("final");
    await openTab("Site sheets");
    expect(screen.getByText(/900 people need 450 nets, in 9 bales/)).toHaveTextContent("1 trip by tricycle");
    expect(screen.getByRole("rowheader", { name: "Kalgoa 1" })).toBeInTheDocument();
  });

  it("lists what the field team has to check, with what the plan uses for now", async () => {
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
    ]);
    show("final");
    await openTab("For the field team");
    expect(screen.getByText("Is there a safe place?")).toBeInTheDocument();
    expect(screen.getByText("The plan uses for now: OK, I checked this")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Download the list/ })).toBeInTheDocument();
  });

  it("prints every part of the plan, not only the open one", async () => {
    const print = vi.fn();
    vi.stubGlobal("print", print); // the test browser cannot print
    show("final");
    await click("Print / PDF");
    expect(screen.getByRole("tabpanel", { name: "Map" })).toBeInTheDocument();
    expect(screen.getByRole("tabpanel", { name: "Site sheets" })).toBeInTheDocument();
    await waitFor(() => expect(print).toHaveBeenCalled(), { timeout: 3000 });
    window.dispatchEvent(new Event("afterprint"));
    await waitFor(() => expect(screen.queryByRole("tabpanel", { name: "Map" })).toBeNull());
  });

  it("says how long the plan took, once it is final", async () => {
    vi.spyOn(api, "timing").mockResolvedValue({
      started_at: "2026-01-05T09:00Z",
      final_at: "2026-01-05T10:35Z",
      minutes: 95,
    });
    show("final");
    expect(await screen.findByText(/It took 1 h 35 min from the start to the final plan/)).toBeInTheDocument();
  });

  it("opens the plan again with a reason, and goes to Review", async () => {
    vi.spyOn(api, "reopenReview").mockResolvedValue(makePlan());
    show("final");
    await click("Change the plan");
    await userEvent.type(screen.getByRole("textbox", { name: "Why?" }), "Two villages counted again");
    await click("Open the plan again");
    expect(api.reopenReview).toHaveBeenCalledWith("mp_test", "Two villages counted again");
    expect(window.location.hash).toBe("#/p/mp_test/review");
  });
});
