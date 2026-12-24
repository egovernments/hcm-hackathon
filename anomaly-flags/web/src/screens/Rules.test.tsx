import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { LiveProvider } from "../live";
import { SessionProvider } from "../session";
import { fakeApi } from "../test/fakeApi";
import { rule, state } from "../test/fixtures";
import { Rules, problems } from "./Rules";

function show(role: "manager" | "supervisor", extra = {}) {
  window.sessionStorage.setItem("niramaya.session", JSON.stringify({ token: "t", user: { id: "x", name: "N", role } }));
  const api = fakeApi({
    "GET /state": { body: state() },
    "GET /rules": {
      body: [
        rule("GEOFENCE"),
        rule("COVERAGE_GAP", {
          name: "Coverage gap",
          params: { grace_minutes: 10, checkpoints: [{ at: "12:00", min_pct: 25 }] },
          defaults: { grace_minutes: 10, checkpoints: [{ at: "12:00", min_pct: 25 }] },
        }),
      ],
    },
    "GET /config-log": { body: [] },
    ...extra,
  });
  render(
    <SessionProvider>
      <LiveProvider pollMs={100000}>
        <Rules />
      </LiveProvider>
    </SessionProvider>,
  );
  return api;
}

describe("Rules", () => {
  it("lets the manager change a number, shows what saving will do, and sends only what changed", async () => {
    const api = show("manager", {
      "PUT /rules/GEOFENCE": { body: { before: {}, after: {}, effect: { created: 1, updated: 0, superseded: 2 } } },
    });
    const card = await screen.findByRole("article", { name: "Out of area" });
    const field = within(card).getByLabelText(/Allowed distance/);
    await userEvent.clear(field);
    await userEvent.type(field, "1.5");
    expect(within(card).getByText(/Saving will/)).toBeInTheDocument();
    expect(within(card).getByText(/1 → 1.5/)).toBeInTheDocument();
    await userEvent.click(within(card).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(api.calls.some((c) => c.method === "PUT")).toBe(true));
    expect(api.calls.find((c) => c.method === "PUT")?.body).toEqual({ params: { radius_factor: 1.5, min_events: 2 } });
  });

  it("lets the manager choose who acts on the new flags of a rule, and a supervisor only see it", async () => {
    const api = show("manager", {
      "PUT /rules/GEOFENCE": { body: { before: {}, after: {}, effect: { created: 0, updated: 0, superseded: 0 } } },
    });
    const card = await screen.findByRole("article", { name: "Out of area" });
    await userEvent.selectOptions(within(card).getByLabelText("Who acts on new flags"), "Campaign manager");
    expect(within(card).getByText(/New flags go to the supervisor → manager/)).toBeInTheDocument();
    await userEvent.click(within(card).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(api.calls.some((c) => c.method === "PUT")).toBe(true));
    expect(api.calls.find((c) => c.method === "PUT")?.body).toEqual({ acts_role: "manager" });
  });
  it("does not let a supervisor change who acts", async () => {
    show("supervisor");
    const card = await screen.findByRole("article", { name: "Out of area" });
    expect(within(card).getByLabelText("Who acts on new flags")).toBeDisabled();
  });

  it("confirms the save and its effect after the new version of the rule has loaded", async () => {
    let saved = false;
    show("manager", {
      "GET /rules": () => ({
        body: [
          rule("GEOFENCE", saved ? { version: 2, severity: "HIGH" } : { version: 1 }),
          rule("RATE", { name: "Too fast" }),
        ],
      }),
      "PUT /rules/GEOFENCE": () => {
        saved = true;
        return { body: { before: {}, after: {}, effect: { created: 1, updated: 0, superseded: 2 } } };
      },
    });
    const find = () => screen.findByRole("article", { name: "Out of area" });
    await userEvent.selectOptions(within(await find()).getByLabelText("Severity"), "HIGH");
    await userEvent.click(within(await find()).getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("version 2")).toBeInTheDocument();
    expect(within(await find()).getByRole("status")).toHaveTextContent("Saved. 1 new, 0 updated, 2 superseded.");
    expect(screen.getAllByRole("status")).toHaveLength(1);
  });

  it("keeps the Save button off until something changed, and Discard restores the values", async () => {
    show("manager");
    const card = await screen.findByRole("article", { name: "Out of area" });
    expect(within(card).getByRole("button", { name: "Save changes" })).toBeDisabled();
    await userEvent.selectOptions(within(card).getByLabelText("Severity"), "HIGH");
    expect(within(card).getByRole("button", { name: "Save changes" })).toBeEnabled();
    await userEvent.click(within(card).getByRole("button", { name: "Discard" }));
    expect(within(card).getByLabelText("Severity")).toHaveValue("MEDIUM");
  });

  it("is read only for a supervisor", async () => {
    show("supervisor");
    const card = await screen.findByRole("article", { name: "Out of area" });
    expect(within(card).getByLabelText(/Allowed distance/)).toBeDisabled();
    expect(within(card).queryByRole("button", { name: "Save changes" })).toBeNull();
    expect(screen.getByText(/Only the campaign manager can change rules/)).toBeInTheDocument();
  });

  it("refuses a value the engine would refuse, next to the field", async () => {
    show("manager");
    const card = await screen.findByRole("article", { name: "Out of area" });
    const field = within(card).getByLabelText(/Deliveries needed/);
    await userEvent.clear(field);
    await userEvent.type(field, "-4");
    expect(within(card).getByRole("alert")).toHaveTextContent("between 0 and 100000");
    expect(within(card).getByRole("button", { name: "Save changes" })).toBeDisabled();
  });

  it("edits the rows of a checkpoint list and will not remove the last one", async () => {
    show("manager");
    const card = await screen.findByRole("article", { name: "Coverage behind plan" });
    await userEvent.click(within(card).getByRole("button", { name: "Add a row" }));
    expect(within(card).getAllByRole("button", { name: /Remove row/ })).toHaveLength(2);
    await userEvent.click(within(card).getByRole("button", { name: "Remove row 2" }));
    expect(within(card).getByRole("button", { name: "Remove row 1" })).toBeDisabled();
  });

  it("shows the engine's refusal and keeps the draft", async () => {
    show("manager", { "PUT /rules/GEOFENCE": { status: 400, body: { detail: "Unknown parameter x" } } });
    const card = await screen.findByRole("article", { name: "Out of area" });
    await userEvent.selectOptions(within(card).getByLabelText("Severity"), "LOW");
    await userEvent.click(within(card).getByRole("button", { name: "Save changes" }));
    expect(await within(card).findByText("Unknown parameter x")).toBeInTheDocument();
    expect(within(card).getByLabelText("Severity")).toHaveValue("LOW");
  });
});

describe("problems()", () => {
  it("flags numbers out of range, bad times and an empty or oversized list", () => {
    expect(problems({ max_per_minute: 8, day_start: "07:00" })).toEqual([]);
    expect(problems({ max_per_minute: -1 })).toHaveLength(1);
    expect(problems({ max_per_minute: Number.NaN })).toHaveLength(1);
    expect(problems({ day_start: "7am" })).toHaveLength(1);
    expect(problems({ checkpoints: [] })).toHaveLength(1);
    expect(problems({ checkpoints: [{ at: "25:00", min_pct: 10 }] })).toHaveLength(1);
  });
});
