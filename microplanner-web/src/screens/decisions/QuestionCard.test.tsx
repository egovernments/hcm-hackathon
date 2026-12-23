import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api, ApiError } from "../../api/client";
import type { LocationDetail } from "../../api/types";
import { makeIssue, makePlace, makePreview } from "../../test/fixtures";
import { QuestionCard } from "./QuestionCard";

vi.mock("../plan/PlanMap", () => ({ PlanMap: () => <div data-testid="map" /> }));

const siteA = makePlace({ id: "loc_site_a1", level: "site", name: "Site Alpha 1", served_by_id: null });
const siteB = makePlace({ id: "loc_site_b1", level: "site", name: "Site Beta 1", parent_id: "loc_ha_b" });
const kalgoa = makePlace({ id: "v1" });
const transport = makeIssue({
  evidence: { bales: 24, current: { vehicle: "motorbike", trips: 12 }, proposed: { vehicle: "tricycle", trips: 2 } },
  suggested_fix: { command: "set_override", location_id: "loc_site_a1", field: "transport_mode", value: "tricycle" },
});

function renderCard(issue = transport) {
  const onDecide = vi.fn().mockResolvedValue(undefined);
  const onChanged = vi.fn().mockResolvedValue(undefined);
  render(
    <QuestionCard
      planId="mp_test"
      issue={issue}
      places={[siteA, siteB, kalgoa]}
      vehicles={["motorbike", "tricycle", "pickup"]}
      busy={false}
      onDecide={onDecide}
      onChanged={onChanged}
      badge="Changes the plan"
      more={(setMode) => <button onClick={() => setMode("ask")}>Ask</button>}
    />,
  );
  return { onDecide, onChanged };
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
    expect(screen.getByText("The site keeps its 12 trips by motorbike.")).toBeInTheDocument(); // if you say no
    expect(api.previewDecision).toHaveBeenCalledWith("mp_test", "iss_1", "accepted");
  });

  it("still lets the user answer when the preview fails", async () => {
    vi.spyOn(api, "previewDecision").mockRejectedValue(new ApiError(409, "The plan has changed"));
    renderCard();
    expect(await screen.findByText("The plan has changed")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Yes, use a tricycle" })).toBeEnabled();
  });

  it("always says what we found, how we know and why it matters", () => {
    renderCard();
    const facts = Object.fromEntries(
      screen.getAllByRole("term").map((term) => [term.textContent, term.nextElementSibling?.textContent]),
    );
    expect(facts["What we found"]).toMatch(/Motorbike: 12 trips/);
    expect(facts["How we know"]).toMatch(/how many bales each vehicle carries/);
    expect(facts["Why it matters"]).toMatch(/Fewer trips/);
    expect(screen.getByText("An estimate, not a count")).toBeInTheDocument();
  });

  it("uses an answer for now and asks the team", async () => {
    const { onDecide } = renderCard();
    await userEvent.click(screen.getByRole("button", { name: "Ask" }));
    await userEvent.click(screen.getByRole("button", { name: "For now: No, keep the motorbike" }));
    expect(onDecide).toHaveBeenCalledWith("rejected", { askTeam: true });
  });

  it("answers yes, and no with a reason", async () => {
    const { onDecide } = renderCard();
    await userEvent.click(screen.getByRole("button", { name: "Yes, use a tricycle" }));
    expect(onDecide).toHaveBeenLastCalledWith("accepted");
    await userEvent.click(screen.getByRole("button", { name: "No, keep the motorbike" }));
    await userEvent.type(screen.getByRole("textbox"), "The road is closed");
    await userEvent.click(screen.getByRole("button", { name: "No, keep the motorbike" }));
    expect(onDecide).toHaveBeenLastCalledWith("rejected", { note: "The road is closed" });
  });

  it("takes another vehicle", async () => {
    const { onDecide } = renderCard();
    await userEvent.click(screen.getByRole("button", { name: "Another vehicle…" }));
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Vehicle" }), "pickup");
    await userEvent.click(screen.getByRole("button", { name: "Use my values" }));
    expect(onDecide).toHaveBeenCalledWith("edited", { note: "", edit: { value: "pickup" } });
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
    expect(onDecide).toHaveBeenCalledWith("edited", {
      note: "",
      edit: { name: "Near Mouroum", population: 160, served_by_id: "loc_site_b1" },
    });
  });

  it("has one button for a note", async () => {
    const { onDecide } = renderCard(makeIssue({ rule: "area_gap_worldpop" }));
    expect(screen.queryByText("If you say yes")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "OK, I checked this" }));
    expect(onDecide).toHaveBeenCalledWith("accepted");
  });

  it("takes a vehicle for each site inside the question", async () => {
    const change = vi.spyOn(api, "changeNumber").mockResolvedValue({} as LocationDetail);
    const { onChanged, onDecide } = renderCard(
      makeIssue({
        rule: "default_value_used",
        location_id: null,
        evidence: { assumed: "motorbike", location_ids: ["loc_site_a1", "loc_site_b1"] },
      }),
    );
    expect(screen.getByRole("button", { name: "Save 0 of 2" })).toBeDisabled();
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Vehicle for Site Beta 1" }), "pickup");
    await userEvent.click(screen.getByRole("button", { name: "Save 1 of 2" }));
    expect(change).toHaveBeenCalledTimes(1);
    expect(change).toHaveBeenCalledWith("mp_test", "loc_site_b1", "transport_mode", {
      value: "pickup",
      reason: "Which vehicle do these sites use?",
    });
    expect(onChanged).toHaveBeenCalledWith("Saved for 1 site");
    await userEvent.click(screen.getByRole("button", { name: "Keep motorbike for all" }));
    expect(onDecide).toHaveBeenCalledWith("accepted");
  });

  it("adds a village nobody counted in the file, with its people and site", async () => {
    const add = vi.spyOn(api, "addSettlement").mockResolvedValue({} as LocationDetail);
    const { onChanged } = renderCard(
      makeIssue({
        rule: "village_without_population",
        location_id: null,
        evidence: { villages: [{ name: "Tikem Sud", row: 7 }] },
      }),
    );
    expect(screen.getByText("Row 7 of your file")).toBeInTheDocument();
    await userEvent.type(screen.getByRole("textbox", { name: "People" }), "470");
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Served by" }), "loc_site_b1");
    await userEvent.click(screen.getByRole("button", { name: "Add it to the plan" }));
    expect(add).toHaveBeenCalledWith(
      "mp_test",
      expect.objectContaining({ name: "Tikem Sud", population: 470, health_area_id: "loc_ha_b" }),
    );
    expect(onChanged).toHaveBeenCalledWith("Added Tikem Sud (470 people)");
  });

  it("puts a village on the map inside the question, and shows why the server refuses", async () => {
    const put = vi.spyOn(api, "setPosition").mockRejectedValueOnce(new ApiError(409, "The plan has changed"));
    put.mockResolvedValue({} as LocationDetail);
    const { onChanged } = renderCard(
      makeIssue({
        rule: "coordinates_far_away",
        location_id: null,
        evidence: { villages: [{ location_id: "v1", name: "Kalgoa 1", km_away: 300 }] },
      }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Put it on the map" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Latitude" }), "9.5");
    expect(screen.getByRole("button", { name: "Save the place" })).toBeDisabled();
    await userEvent.type(screen.getByRole("textbox", { name: "Longitude" }), "15.5");
    await userEvent.click(screen.getByRole("button", { name: "Save the place" }));
    expect(await screen.findByText("The plan has changed")).toBeInTheDocument();
    expect(onChanged).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Save the place" }));
    expect(put).toHaveBeenLastCalledWith("mp_test", "v1", expect.objectContaining({ latitude: 9.5, longitude: 15.5 }));
    expect(onChanged).toHaveBeenCalledWith("Put Kalgoa 1 on the map");
  });

  it("offers no answer to a question that closes by itself", () => {
    renderCard(makeIssue({ rule: "boundary_unmatched" }));
    expect(screen.getByText(/each of its places is decided/)).toBeInTheDocument();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });
});
