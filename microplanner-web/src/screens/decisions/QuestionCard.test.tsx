import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api, ApiError } from "../../api/client";
import { makeIssue, makePlace, makePreview } from "../../test/fixtures";
import { QuestionCard } from "./QuestionCard";

vi.mock("../plan/PlanMap", () => ({ PlanMap: () => <div data-testid="map" /> }));

const siteA = makePlace({ id: "loc_site_a1", level: "site", name: "Site Alpha 1", served_by_id: null });
const siteB = makePlace({ id: "loc_site_b1", level: "site", name: "Site Beta 1", parent_id: "loc_ha_b" });
const transport = makeIssue({
  evidence: { bales: 24, current: { vehicle: "motorbike", trips: 12 }, proposed: { vehicle: "tricycle", trips: 2 } },
  suggested_fix: { command: "set_override", location_id: "loc_site_a1", field: "transport_mode", value: "tricycle" },
});

function renderCard(issue = transport) {
  const onDecide = vi.fn().mockResolvedValue(undefined);
  const onSkip = vi.fn();
  const onByHand = vi.fn();
  render(
    <QuestionCard
      planId="mp_test"
      issue={issue}
      places={[siteA, siteB]}
      outlines={[]}
      vehicles={["motorbike", "tricycle", "pickup"]}
      busy={false}
      onDecide={onDecide}
      onByHand={onByHand}
      onSkip={onSkip}
    />,
  );
  return { onDecide, onSkip, onByHand };
}

describe("QuestionCard", () => {
  beforeEach(() => {
    vi.spyOn(api, "previewDecision").mockResolvedValue(makePreview({ closes: ["iss_2"] }));
  });

  it("shows the question and what a yes would change, before anything is changed", async () => {
    renderCard();
    expect(screen.getByRole("heading", { name: "Use a tricycle for Site Alpha 1?" })).toBeInTheDocument();
    expect(await screen.findByText("Transport trips: 15 → 5")).toBeInTheDocument();
    expect(screen.getByText("It also answers 1 other question.")).toBeInTheDocument();
    expect(screen.getByText("Nothing changes.")).toBeInTheDocument();
    expect(api.previewDecision).toHaveBeenCalledWith("mp_test", "iss_1", "accepted");
  });

  it("still lets the user answer when the preview fails", async () => {
    vi.spyOn(api, "previewDecision").mockRejectedValue(new ApiError(409, "The plan has changed"));
    renderCard();
    expect(await screen.findByText("The plan has changed")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Yes, use a tricycle" })).toBeEnabled();
  });

  it("answers yes, no with a reason, and later", async () => {
    const { onDecide, onSkip } = renderCard();
    await userEvent.click(screen.getByRole("button", { name: "Yes, use a tricycle" }));
    expect(onDecide).toHaveBeenLastCalledWith("accepted");
    await userEvent.click(screen.getByRole("button", { name: "Decide later" }));
    expect(onSkip).toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "No, keep the motorbike" }));
    await userEvent.type(screen.getByRole("textbox"), "The road is closed");
    await userEvent.click(screen.getByRole("button", { name: "No, keep the motorbike" }));
    expect(onDecide).toHaveBeenLastCalledWith("rejected", "The road is closed");
  });

  it("takes another vehicle", async () => {
    const { onDecide } = renderCard();
    await userEvent.click(screen.getByRole("button", { name: "Something else…" }));
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Vehicle" }), "pickup");
    await userEvent.click(screen.getByRole("button", { name: "Use my values" }));
    expect(onDecide).toHaveBeenCalledWith("edited", "", { value: "pickup" });
  });

  it("asks for the people of a village nobody counted, with a map of the spot", async () => {
    const { onDecide } = renderCard(
      makeIssue({
        rule: "missed_settlement",
        location_id: null,
        message: "42 buildings are in no village.",
        evidence: { latitude: 9.3, longitude: 15.3 },
        suggested_fix: {
          command: "add_settlement",
          name: "Near Mouroum",
          health_area_id: "loc_ha_b",
          served_by_id: "loc_site_b1",
          population: null,
        },
      }),
    );
    expect(screen.getByTestId("map")).toBeInTheDocument();
    expect(api.previewDecision).not.toHaveBeenCalled(); // nothing to try before the number is known
    await userEvent.click(screen.getByRole("button", { name: "Yes: say how many people" }));
    expect(screen.getByRole("button", { name: "Use my values" })).toBeDisabled();
    await userEvent.type(screen.getByRole("textbox", { name: "People" }), "160");
    await userEvent.click(screen.getByRole("button", { name: "Use my values" }));
    expect(onDecide).toHaveBeenCalledWith("edited", "", {
      name: "Near Mouroum",
      population: 160,
      served_by_id: "loc_site_b1",
    });
  });

  it("has one button for a note", async () => {
    const { onDecide } = renderCard(makeIssue({ rule: "area_gap_worldpop" }));
    expect(screen.queryByText("If you say yes")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "OK, I checked this" }));
    expect(onDecide).toHaveBeenCalledWith("accepted");
  });

  it("leads to the sites when the answer is to put something right there", async () => {
    const { onByHand, onDecide } = renderCard(makeIssue({ rule: "site_without_position" }));
    expect(screen.getByRole("heading", { name: "Where are these sites?" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Show the sites and villages" }));
    expect(onByHand).toHaveBeenCalled();
    expect(onDecide).not.toHaveBeenCalled();
  });

  it("offers no answer to a question that closes by itself", () => {
    renderCard(makeIssue({ rule: "boundary_unmatched" }));
    expect(screen.getByText(/each of its places is decided/)).toBeInTheDocument();
    expect(screen.getAllByRole("button")).toHaveLength(1); // Next question
  });
});
