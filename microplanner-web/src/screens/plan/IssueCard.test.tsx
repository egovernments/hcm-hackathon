import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { makeIssue, makePlace } from "../../test/fixtures";
import { IssueCard } from "./IssueCard";

const siteB = makePlace({ id: "loc_site_b1", level: "site", name: "Site Beta 1", parent_id: "loc_ha_b" });
const transport = makeIssue({
  evidence: { current: { vehicle: "motorbike", trips: 12 }, proposed: { vehicle: "tricycle", trips: 2 } },
  suggested_fix: { command: "set_override", location_id: "loc_site_a1", field: "transport_mode", value: "tricycle" },
});

function renderCard(issue = transport, onDecide = vi.fn().mockResolvedValue(undefined)) {
  render(
    <IssueCard
      issue={issue}
      sites={[siteB]}
      villages={[]}
      vehicles={["motorbike", "tricycle", "pickup"]}
      busy={false}
      onDecide={onDecide}
    />,
  );
  return onDecide;
}

describe("IssueCard", () => {
  it("shows the message, its kind and the facts behind it", () => {
    renderCard();
    expect(screen.getByText(transport.message)).toBeInTheDocument();
    expect(screen.getByText("Transport")).toBeInTheDocument();
    expect(screen.getByText("12 trips")).toBeInTheDocument();
    expect(screen.getByText("2 trips")).toBeInTheDocument();
  });

  it("accepts the suggested fix", async () => {
    const onDecide = renderCard();
    await userEvent.click(screen.getByRole("button", { name: "Accept" }));
    expect(onDecide).toHaveBeenCalledWith("accepted");
  });

  it("rejects with a note", async () => {
    const onDecide = renderCard();
    await userEvent.click(screen.getByRole("button", { name: "Reject" }));
    await userEvent.type(screen.getByRole("textbox"), "The road is closed to tricycles");
    await userEvent.click(screen.getByRole("button", { name: "Reject" }));
    expect(onDecide).toHaveBeenCalledWith("rejected", "The road is closed to tricycles");
  });

  it("edits the fix: another vehicle", async () => {
    const onDecide = renderCard();
    await userEvent.click(screen.getByRole("button", { name: "Edit" }));
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Vehicle" }), "pickup");
    await userEvent.click(screen.getByRole("button", { name: "Use my values" }));
    expect(onDecide).toHaveBeenCalledWith("edited", "", { value: "pickup" });
  });

  it("asks for the people of a village the buildings found before adding it", async () => {
    const missed = makeIssue({
      rule: "missed_settlement",
      message: "42 buildings 3.2 km SW of Mouroum are in no village.",
      suggested_fix: {
        command: "add_settlement",
        name: "Near Mouroum",
        health_area_id: "loc_ha_b",
        served_by_id: "loc_site_b1",
        population: null,
      },
    });
    const onDecide = renderCard(missed);
    expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Add it: say how many people" }));

    const send = screen.getByRole("button", { name: "Use my values" });
    expect(send).toBeDisabled();
    await userEvent.type(screen.getByRole("textbox", { name: "People" }), "160");
    await userEvent.click(send);
    expect(onDecide).toHaveBeenCalledWith("edited", "", {
      name: "Near Mouroum",
      population: 160,
      served_by_id: "loc_site_b1",
    });
  });

  it("offers no decision on an issue that closes by itself", () => {
    renderCard(makeIssue({ rule: "boundary_unmatched", suggested_fix: null }));
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText(/each of its places is decided/)).toBeInTheDocument();
  });

  it("marks an issue without a fix as handled", async () => {
    const onDecide = renderCard(makeIssue({ rule: "area_gap_worldpop", suggested_fix: null }));
    await userEvent.click(screen.getByRole("button", { name: "Mark as handled" }));
    expect(onDecide).toHaveBeenCalledWith("accepted");
  });
});
