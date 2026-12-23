import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import * as client from "./api/client";

vi.mock("./api/client");

const campaign = { tenant: "xx", campaign: "C-1", countries: ["Land"], states: ["State"], latest_cycle: 2, last_date: "2026-01-31" };
const columns = [
  { key: "ward", label: "Ward" },
  { key: "reached", label: "Reached" },
];
const spec = { dataset: "distribution", title: "Coverage by ward", columns: ["ward", "reached"] };

beforeEach(() => {
  client.getCampaign.mockResolvedValue(campaign);
  client.getCampaigns.mockResolvedValue([{ campaign: "C-1", name: "Round one", latest_cycle: 2, last_date: "2026-01-31" }]);
  client.getDatasets.mockResolvedValue([{ key: "distribution", columns }]);
  client.sendChat.mockResolvedValue({
    type: "preview",
    session_id: "s1",
    spec,
    sample_rows: [{ ward: "Sample ward", reached: 1 }],
    logic: ["Counts children once per cycle."],
    estimated_rows: 10,
  });
  client.runReport.mockResolvedValue({ spec, title: spec.title, columns, rows: [{ ward: "Ward one", reached: 5 }], logic: [] });
});

afterEach(() => vi.resetAllMocks());

describe("the screen", () => {
  it("goes from a suggested question to a preview and then the report", async () => {
    render(<App />);
    expect(await screen.findByText(/Tenant xx/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Coverage by ward, lowest first/ }));
    expect(await screen.findByText("Preview: sample data, not real")).toBeTruthy();
    expect(screen.getByText("Sample ward")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Generate report" }));
    expect(await screen.findByText("Ward one")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Download Excel" })).toBeTruthy();
  });

  it("sends a typed question and offers the choices asked for", async () => {
    client.sendChat.mockResolvedValue({ type: "question", session_id: "s1", question: "Which cycle?", options: ["Cycle 1"] });
    render(<App />);
    fireEvent.change(screen.getByLabelText("Type your question"), { target: { value: "coverage" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByRole("button", { name: "Cycle 1" })).toBeTruthy();
  });
});
