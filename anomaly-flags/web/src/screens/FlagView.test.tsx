import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { FlagDetail } from "../api/types";
import { LiveProvider } from "../live";
import { SessionProvider } from "../session";
import { fakeApi, type Handler, type Reply } from "../test/fakeApi";
import { detail, flag, investigation, state } from "../test/fixtures";
import { FlagView } from "./FlagView";

vi.mock("../components/FlagMap", () => ({
  FlagMap: ({ label, showUnvisited, route }: { label: string; showUnvisited?: boolean; route?: unknown[] }) => (
    <div role="region" aria-label={label} data-unvisited={showUnvisited} data-route={route?.length ?? 0} />
  ),
}));

const at = (status: FlagDetail["flag"]["status"], next: FlagDetail["next_statuses"]) =>
  detail({ flag: { ...detail().flag, status }, next_statuses: next });

function open(routes: Record<string, Handler | Reply> = {}, onNext: (() => void) | null = vi.fn()) {
  window.sessionStorage.setItem(
    "niramaya.session",
    JSON.stringify({ token: "t", user: { id: "S-1", name: "S", role: "supervisor" } }),
  );
  const api = fakeApi({
    "GET /state": { body: state() },
    "GET /flags/2": { body: detail() },
    "GET /flags/2/investigation": { body: investigation() },
    ...routes,
  });
  render(
    <SessionProvider>
      <LiveProvider pollMs={100000}>
        <FlagView id={2} onNext={onNext} />
      </LiveProvider>
    </SessionProvider>,
  );
  return api;
}
const click = async (name: string | RegExp) => userEvent.click(await screen.findByRole("button", { name }));
const move = "POST /flags/2/transition";

describe("FlagView: what it says", () => {
  it("explains the flag in words, then the checks, the evidence and the possible explanations", async () => {
    open();
    expect(await screen.findByText(/recorded 5 deliveries up to 3.6 km from the centre/)).toBeInTheDocument();
    expect(await screen.findByText("Call the worker")).toBeInTheDocument();
    const titles = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(titles.slice(0, 3)).toEqual(["What to check first", "The evidence", "What could explain it"]);
    expect(screen.getByRole("region", { name: /Map of the assigned area/ })).toBeInTheDocument();
    expect(screen.getByText("Furthest from the area centre")).toBeInTheDocument();
  });

  it("points to the worker's other flags that still need handling, not to finished ones", async () => {
    open({
      "GET /flags/2": {
        body: detail({
          other_flags_for_worker: [
            { id: 7, rule_id: "RATE", status: "OPEN", title: "9 deliveries recorded within one minute (limit 8)" },
            { id: 8, rule_id: "RATE", status: "CLOSED", title: "old one" },
          ],
        }),
      },
    });
    expect(await screen.findByRole("link", { name: "9 deliveries in one minute" })).toHaveAttribute(
      "href",
      "#/flags/7",
    );
    expect(screen.queryByRole("link", { name: "old one" })).toBeNull();
  });

  const withEvidence = (rule_id: string, evidence: Record<string, unknown>, over: Partial<FlagDetail> = {}) => ({
    "GET /flags/2": { body: detail({ flag: { ...detail().flag, rule_id, evidence }, ...over }) },
  });
  it("draws the picture that fits each rule", async () => {
    open(withEvidence("LOAD_MISMATCH", { issued: 90, delivered: 62, returned: 3, unaccounted: 25, tolerance_pct: 10 }));
    expect(
      await screen.findByRole("img", { name: "90 units issued: 62 delivered, 3 returned, 25 unaccounted for" }),
    ).toBeInTheDocument();
  });
  it("shows a sync gap with its end, or as still going on", async () => {
    open(withEvidence("DOWN_SYNC", { last_sync: "14:00", limit_minutes: 60, gap_minutes: 75 }));
    expect(await screen.findByRole("img", { name: /No sync from 14:00, still going on/ })).toBeInTheDocument();
  });
  it("counts and maps the unvisited households for a coverage flag", async () => {
    open(
      withEvidence(
        "COVERAGE_GAP",
        { checkpoint: "15:00", visited: 1, assigned: 2, visited_pct: 50, expected_min_pct: 60 },
        {
          households: [
            { lat: 1, lon: 1, visited: true },
            { lat: 1, lon: 2, visited: false },
          ],
        },
      ),
    );
    expect(await screen.findByText(/no delivery yet \(1 of 2\)/)).toBeInTheDocument();
    expect(screen.getByRole("region", { name: /households assigned/ })).toHaveAttribute("data-unvisited", "true");
  });
  const track = [1, 2, 3].map((n) => ({ lat: 12.9 + n / 100, lon: 77.6 }));
  it.each([
    ["GEOFENCE", {}],
    ["COVERAGE_GAP", { checkpoint: "15:00", visited: 1, assigned: 2, visited_pct: 50, expected_min_pct: 60 }],
  ])("draws the worker's route on the map of a %s flag and says what the dots are", async (id, evidence) => {
    open(withEvidence(id, evidence, { route: track, households: [{ lat: 1, lon: 2, visited: false }] }));
    expect(await screen.findByText(/blue dots show where the phone was/)).toBeInTheDocument();
    expect(screen.getByRole("region", { name: /^Map of/ })).toHaveAttribute("data-route", "3");
  });
  it("does not mention a route when there are no positions to draw", async () => {
    open(withEvidence("GEOFENCE", {}, { route: [] }));
    expect(await screen.findByText(/compared with the assigned area/)).toBeInTheDocument();
    expect(screen.queryByText(/blue dots/)).toBeNull();
  });
  it("says a cross-team record exists without showing it", async () => {
    open(
      withEvidence("DUPLICATE_BENEFICIARY", {
        beneficiary: "B-1",
        cycle: 1,
        cross_team_match: true,
        deliveries: [{ worker: "W-02", time: "10:00", household: "H-1" }],
      }),
    );
    expect(await screen.findByText("Another team's record")).toBeInTheDocument();
    expect(screen.getByText(/The campaign manager can see both/)).toBeInTheDocument();
  });
  it("still shows the numbers for a rule it does not know", async () => {
    open(withEvidence("NEW_RULE", { something_odd: 7 }));
    expect(await screen.findByText("Something odd")).toBeInTheDocument();
  });
  it("explains a flag that cannot be opened, with a way to try again", async () => {
    open({ "GET /flags/2": { status: 404, body: { detail: "Flag not found" } } });
    expect(await screen.findByRole("alert")).toHaveTextContent("Flag not found");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});

describe("FlagView: deciding", () => {
  it("offers only review and dismiss on a new flag, and starts the review with one click", async () => {
    const api = open({ [move]: { body: at("IN_REVIEW", ["DISMISSED", "VALIDATED"]) } });
    expect(await screen.findByRole("button", { name: "Start review" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Confirm it is real" })).toBeNull();
    await click("Start review");
    expect(await screen.findByRole("button", { name: "Confirm it is real" })).toBeInTheDocument();
    expect(api.calls.find((c) => c.path.endsWith("/transition"))?.body).toEqual({ to: "IN_REVIEW", note: "" });
  });

  it("asks for a note before confirming", async () => {
    const api = open({
      "GET /flags/2": { body: at("IN_REVIEW", ["DISMISSED", "VALIDATED"]) },
      [move]: { body: at("VALIDATED", ["ACTION_TAKEN"]) },
    });
    await click("Confirm it is real");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/Note/), "spoke to them");
    await click("Save");
    expect(await screen.findByRole("button", { name: "Record the action taken" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Dismiss/ })).toBeNull();
    expect(api.calls.find((c) => c.path.endsWith("/transition"))?.body).toEqual({
      to: "VALIDATED",
      note: "spoke to them",
    });
  });

  it("will not dismiss without a reason, and needs five characters for the reason Other", async () => {
    const api = open({ [move]: { body: at("DISMISSED", []) } });
    await click(/Dismiss/);
    const save = screen.getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();
    await userEvent.selectOptions(screen.getByLabelText(/Why is it not a problem/), "OTHER");
    await userEvent.type(screen.getByLabelText(/Note/), "abcd");
    expect(save).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/Note/), "e");
    await userEvent.click(save);
    expect(await screen.findByRole("button", { name: "Go to the next flag" })).toBeInTheDocument();
    expect(api.calls.find((c) => c.path.endsWith("/transition"))?.body).toEqual({
      to: "DISMISSED",
      note: "abcde",
      reason_code: "OTHER",
    });
  });

  it("keeps the reason and note when a save fails, and saves them the second time", async () => {
    let n = 0;
    open({
      [move]: () => (++n === 1 ? { status: 502, body: { detail: "bad gateway" } } : { body: at("DISMISSED", []) }),
    });
    await click(/Dismiss/);
    await userEvent.selectOptions(screen.getByLabelText(/Why is it not a problem/), "DEVICE_OR_NETWORK");
    await userEvent.type(screen.getByLabelText(/Note/), "battery died");
    await click("Save");
    expect(await screen.findByRole("alert")).toHaveTextContent(/Not saved.*still here/);
    expect(screen.getByLabelText(/Note/)).toHaveValue("battery died");
    expect(screen.getByLabelText(/Why is it not a problem/)).toHaveValue("DEVICE_OR_NETWORK");
    await click("Save again");
    expect(await screen.findByText("Dismissed")).toBeInTheDocument();
  });

  it("notices that the flag was moved on elsewhere, keeps the note and shows the latest", async () => {
    let current = at("IN_REVIEW", ["DISMISSED", "VALIDATED"]);
    open({
      "GET /flags/2": () => ({ body: current }),
      [move]: () => {
        current = at("VALIDATED", ["ACTION_TAKEN"]);
        return { status: 409, body: { detail: "This flag was just changed by someone else." } };
      },
    });
    await click("Confirm it is real");
    await userEvent.type(screen.getByLabelText(/Note/), "my note");
    await click("Save");
    expect(await screen.findByText("This flag changed while it was open.")).toBeInTheDocument();
    expect(screen.getByLabelText(/Note/)).toHaveValue("my note");
    await click("Show the latest");
    await click("Record the action taken");
    expect(screen.getByLabelText(/Note/)).toHaveValue("my note");
  });

  it("loads the flag again when the live list says it moved on", async () => {
    let status: "OPEN" | "IN_REVIEW" = "OPEN";
    window.sessionStorage.setItem(
      "niramaya.session",
      JSON.stringify({ token: "t", user: { id: "S-1", name: "S", role: "supervisor" } }),
    );
    fakeApi({
      "GET /state": () => ({ body: state({ flags: [flag(2, { status })] }) }),
      "GET /flags/2": () => ({
        body: status === "OPEN" ? detail() : at("IN_REVIEW", ["DISMISSED", "VALIDATED"]),
      }),
      "GET /flags/2/investigation": { body: investigation() },
    });
    render(
      <SessionProvider>
        <LiveProvider pollMs={40}>
          <FlagView id={2} onNext={null} />
        </LiveProvider>
      </SessionProvider>,
    );
    await screen.findByRole("button", { name: "Start review" });
    status = "IN_REVIEW";
    expect(await screen.findByRole("button", { name: "Confirm it is real" })).toBeInTheDocument();
  });

  it("switches saving off while the engine cannot be reached", async () => {
    let n = 0;
    window.sessionStorage.setItem(
      "niramaya.session",
      JSON.stringify({ token: "t", user: { id: "S-1", name: "S", role: "supervisor" } }),
    );
    fakeApi({
      "GET /state": () => (++n === 1 ? { body: state() } : { status: 502, body: {} }),
      "GET /flags/2": { body: detail() },
      "GET /flags/2/investigation": { body: investigation() },
    });
    render(
      <SessionProvider>
        <LiveProvider pollMs={40}>
          <FlagView id={2} onNext={null} />
        </LiveProvider>
      </SessionProvider>,
    );
    await waitFor(() => expect(screen.getByRole("button", { name: "Start review" })).toBeDisabled());
    expect(screen.getByText(/works again once the connection is back/)).toBeInTheDocument();
  });

  it("tells someone who is not responsible who is, and lets them comment", async () => {
    open({ "GET /flags/2": { body: detail({ next_statuses: [] }) }, "POST /flags/2/comment": { body: { ok: true } } });
    expect(await screen.findByText(/Only the person responsible \(S-1\)/)).toBeInTheDocument();
    const history = screen.getByRole("region", { name: "History" });
    await userEvent.type(within(history).getByLabelText("Add a comment"), "Seen by the manager");
    await click("Add comment");
    await waitFor(() => expect(within(history).getByLabelText("Add a comment")).toHaveValue(""));
  });
});
