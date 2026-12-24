import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../../api/client";
import type { RateChange, SavedScenario } from "../../api/types";
import { PlanMasterData } from "../../components/Currency";
import { makeMasterData, makePlace, makePlan, makeRate, makeScenario, makeTried } from "../../test/fixtures";
import { TryPage } from "./TryPage";

const rates = [
  { ...makeRate("net_cost", 1250), category: "cost", unit: "money", source: "master_data" },
  { ...makeRate("area_norm.urban.households_per_team_day", 90), category: "workforce", source: "master_data" },
  { ...makeRate("agents_per_team", 2), category: "workforce" },
  { ...makeRate("area_class.urban.min_buildings_per_km2", 1500), category: "facts", source: "master_data" },
];
const area = makePlace({ id: "loc_ha_a", level: "health_area", name: "HA Alpha", parent_id: null });

/** The server's scenarios of the plan, for the fake API. */
let kept: SavedScenario[] = [];

beforeEach(() => {
  kept = [];
  vi.spyOn(api, "scenarios").mockImplementation(async () => [...kept]);
  vi.spyOn(api, "saveScenario").mockImplementation(async (_, name, changes) => {
    const same = kept.find((s) => s.name === name);
    const row = makeScenario({ id: same?.id ?? `sc_${kept.length + 1}`, name, changes });
    kept = same ? kept.map((s) => (s === same ? row : s)) : [...kept, row];
    return row;
  });
  vi.spyOn(api, "deleteScenario").mockImplementation(async (_, id) => {
    kept = kept.filter((s) => s.id !== id);
    return null;
  });
  vi.spyOn(api, "applyScenario").mockResolvedValue(makeTried().totals);
  vi.spyOn(api, "rates").mockResolvedValue(rates);
  vi.spyOn(api, "allLocations").mockResolvedValue([area]);
  vi.spyOn(api, "tryRates").mockResolvedValue(makeTried());
  vi.spyOn(api, "applyRates").mockResolvedValue(makeTried().totals);
  window.location.hash = "#/p/mp_test/try?from=decisions";
});
afterEach(() => vi.restoreAllMocks());

function show(status: "issue_review" | "final" = "issue_review") {
  const onChange = vi.fn().mockResolvedValue(undefined);
  render(
    <PlanMasterData.Provider value={makeMasterData()}>
      <TryPage plan={makePlan({ status })} from="decisions" onChange={onChange} />
    </PlanMasterData.Provider>,
  );
  return onChange;
}

const lastChanges = () => (vi.mocked(api.tryRates).mock.calls.at(-1)?.[1] ?? []) as RateChange[];

describe("Try it out", () => {
  it("groups the plan's figures and leaves the facts out", async () => {
    show();
    expect(await screen.findByRole("group", { name: "Unit costs" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Workforce by area type" })).toHaveTextContent(
      "≈ 2.2 workers per 100 households a day",
    );
    expect(screen.queryByText(/Buildings per km²/)).not.toBeInTheDocument();
    expect(api.tryRates).not.toHaveBeenCalled(); // nothing tried, nothing asked
  });

  it("asks the server what a figure gives, and shows the cost first and in money", async () => {
    const user = userEvent.setup();
    show();
    await user.type(await screen.findByLabelText("One net, delivered"), "1500");
    await waitFor(() => expect(lastChanges()).toEqual([{ key: "net_cost", location_id: null, value: 1500 }]));
    const totals = await screen.findByRole("table", { name: "Totals now and tried" });
    const rows = within(totals).getAllByRole("row");
    expect(rows[1]).toHaveTextContent("Total cost$1,500,000$1,468,800−$31,200");
    expect(within(totals).getByText("Transport trips").closest("tr")).toHaveClass("moved");
    expect(screen.getByText("HA Alpha")).toBeInTheDocument(); // the health area that changes most
    expect(api.applyRates).not.toHaveBeenCalled();
  });

  it("tries a figure for one health area only", async () => {
    const user = userEvent.setup();
    show();
    const row = (await screen.findByLabelText("One net, delivered")).closest(".divided") as HTMLElement;
    await user.click(within(row).getByRole("button", { name: "only for one health area…" }));
    await user.selectOptions(within(row).getByLabelText(/for which health area/), "loc_ha_a");
    const own = within(row).getByLabelText("One net, delivered, HA Alpha only");
    await user.clear(own);
    await user.type(own, "900");
    await waitFor(() => expect(lastChanges()).toEqual([{ key: "net_cost", location_id: "loc_ha_a", value: 900 }]));
  });

  it("applies the figures with a reason, then goes back to the step it came from", async () => {
    const user = userEvent.setup();
    const onChange = show();
    await user.type(await screen.findByLabelText("One net, delivered"), "1500");
    await user.click(screen.getByRole("button", { name: "Apply…" }));
    await user.type(screen.getByLabelText("Why?"), "New supplier price");
    await user.click(screen.getByRole("button", { name: "Apply 1 figure to the plan" }));
    await waitFor(() =>
      expect(api.applyRates).toHaveBeenCalledWith(
        "mp_test",
        [{ key: "net_cost", location_id: null, value: 1500 }],
        "New supplier price",
      ),
    );
    expect(onChange).toHaveBeenCalled();
    expect(window.location.hash).toBe("#/p/mp_test/decisions");
  });

  it("keeps scenarios with the plan, compares them side by side, and resets", async () => {
    const user = userEvent.setup();
    show();
    const net = await screen.findByLabelText("One net, delivered");
    await user.type(net, "1500");
    await user.type(screen.getByLabelText("Scenario name"), "Dear nets");
    await user.click(screen.getByRole("button", { name: "Keep these figures" }));
    await user.clear(net);
    await user.type(net, "900");
    await user.type(screen.getByLabelText("Scenario name"), "Cheap nets");
    await user.click(screen.getByRole("button", { name: "Keep these figures" }));
    const list = await screen.findByRole("list", { name: "Scenarios" });
    expect(await within(list).findByText("Cheap nets")).toBeInTheDocument();
    expect(within(list).getByText("Dear nets")).toBeInTheDocument();
    expect(api.saveScenario).toHaveBeenCalledWith("mp_test", "Dear nets", [
      { key: "net_cost", location_id: null, value: 1500 },
    ]);

    // with two scenarios the comparison opens by itself
    const table = await screen.findByRole("table", { name: "Scenarios side by side" });
    expect(within(table).getByText("Cheap nets")).toBeInTheDocument();
    const asked = vi.mocked(api.tryRates).mock.calls.map((c) => c[1]);
    expect(asked).toContainEqual([{ key: "net_cost", location_id: null, value: 1500 }]);
    expect(asked).toContainEqual([{ key: "net_cost", location_id: null, value: 900 }]);

    expect(within(table).getByText("Lowest cost")).toBeInTheDocument(); // the fake API: every try saves the same

    await user.click(within(list).getByRole("button", { name: "Delete Dear nets" }));
    await waitFor(() => expect(within(list).queryByText("Dear nets")).not.toBeInTheDocument());
    expect(api.deleteScenario).toHaveBeenCalledWith("mp_test", "sc_1");
    await user.click(screen.getByRole("button", { name: "Reset" }));
    expect(net).toHaveValue("");
  });

  it("goes ahead with one scenario of the comparison, with a reason", async () => {
    const user = userEvent.setup();
    const onChange = show();
    const net = await screen.findByLabelText("One net, delivered");
    for (const [value, name] of [
      ["1500", "Dear nets"],
      ["900", "Cheap nets"],
    ] as const) {
      await user.clear(net);
      await user.type(net, value);
      await user.type(screen.getByLabelText("Scenario name"), name);
      await user.click(screen.getByRole("button", { name: "Keep these figures" }));
      await screen.findByRole("button", { name: name });
    }
    const table = await screen.findByRole("table", { name: "Scenarios side by side" });
    expect(within(table).getAllByText(/One net, delivered:/)).toHaveLength(2); // what each one changes
    await user.click(within(table).getAllByRole("button", { name: "Go ahead with this one" })[1] as HTMLElement);
    await user.type(screen.getByLabelText("Why?"), "The cheaper supplier signed");
    await user.click(screen.getByRole("button", { name: "Go ahead with Cheap nets" }));
    await waitFor(() =>
      expect(api.applyScenario).toHaveBeenCalledWith("mp_test", "sc_2", "The cheaper supplier signed"),
    );
    expect(onChange).toHaveBeenCalled();
  });

  it("shows the scenarios kept earlier, which one was applied, and lets the user pick what to compare", async () => {
    kept = ["a", "b", "c", "d"].map((id, i) =>
      makeScenario({ id, name: `Scenario ${id}`, applied_at: i === 0 ? "2026-12-20T09:00:00Z" : null }),
    );
    const user = userEvent.setup();
    show();
    const list = await screen.findByRole("list", { name: "Scenarios" });
    expect(within(list).getByText(/applied/)).toBeInTheDocument();
    const table = await screen.findByRole("table", { name: "Scenarios side by side" });
    expect(within(table).queryByText("Scenario a")).not.toBeInTheDocument(); // the newest three
    expect(screen.getByRole("checkbox", { name: "Compare Scenario a" })).toBeDisabled(); // three already
    await user.click(screen.getByRole("checkbox", { name: "Compare Scenario b" }));
    await user.click(screen.getByRole("checkbox", { name: "Compare Scenario a" }));
    expect(await within(table).findByText("Scenario a")).toBeInTheDocument();
    await user.click(within(list).getByRole("button", { name: "Scenario a" })); // its figures on the left
    expect(screen.getByLabelText("One net, delivered")).toHaveValue("900");
  });

  it("is closed for a final plan", () => {
    show("final");
    expect(screen.getByText(/This plan is final/)).toBeInTheDocument();
    expect(api.rates).not.toHaveBeenCalled();
  });
});
