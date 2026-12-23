import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { AppState, FlagRow } from "../api/types";
import { App } from "../App";
import { LiveProvider } from "../live";
import { SessionProvider } from "../session";
import { fakeApi, type Handler, type Reply } from "../test/fakeApi";
import { detail, flag, investigation, state, worker } from "../test/fixtures";
import { Flags } from "./Flags";

vi.mock("../components/FlagMap", () => ({
  FlagMap: ({ label }: { label: string }) => <div role="region" aria-label={label} />,
}));

const signIn = (role: "supervisor" | "manager") =>
  window.sessionStorage.setItem("niramaya.session", JSON.stringify({ token: "t", user: { id: "x", name: "N", role } }));
const flagRoutes = (flags: FlagRow[]) =>
  Object.fromEntries(
    flags.flatMap((f): [string, Reply][] => [
      [`GET /flags/${f.id}`, { body: detail({ flag: { ...detail().flag, ...f } }) }],
      [`GET /flags/${f.id}/investigation`, { body: investigation() }],
    ]),
  );
const title = (name: string | RegExp) => screen.findByRole("heading", { level: 1, name });

function show(s: AppState | Handler, flags: FlagRow[], pollMs = 100000) {
  signIn("supervisor");
  fakeApi({ "GET /state": typeof s === "function" ? s : { body: s }, ...flagRoutes(flags) });
  return render(
    <SessionProvider>
      <LiveProvider pollMs={pollMs}>
        <Flags flag={null} />
      </LiveProvider>
    </SessionProvider>,
  );
}

const two = [
  flag(4, {
    worker_id: "W-08",
    severity: "HIGH",
    rule_id: "RATE",
    title: "12 deliveries recorded within one minute (limit 8)",
  }),
  flag(5, { worker_id: "W-12" }),
  flag(6, { worker_id: "W-08", severity: "LOW", rule_id: "DOWN_SYNC", title: "No sync since 09:59 (limit 60 min)" }),
];

describe("Flags", () => {
  it("counts people, not flags, and groups the flags of one worker", async () => {
    show(state({ flags: two }), two);
    expect(await title("2 workers to speak to")).toBeInTheDocument();
    expect(screen.getByText("3 flags to handle, 1 high priority")).toBeInTheDocument();
    const list = screen.getByRole("region", { name: "Flags by worker" });
    expect(
      within(list)
        .getAllByRole("link")
        .map((a) => a.getAttribute("href")),
    ).toEqual(["#/flags/4", "#/flags/6", "#/flags/5"]);
    expect(within(list).getAllByText("waiting 50 min")).toHaveLength(3);
    expect(await title("12 deliveries in one minute")).toBeInTheDocument();
  });

  it("does not swap the open flag when a more serious one arrives", async () => {
    let flags = [two[1]!];
    const late = flag(9, { worker_id: "W-01", severity: "HIGH", title: "new and serious" });
    show(() => ({ body: state({ flags }) }), [two[1]!, late], 40);
    await waitFor(() => expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(2));
    flags = [two[1]!, late];
    const list = screen.getByRole("region", { name: "Flags by worker" });
    await waitFor(() => expect(within(list).getAllByRole("link")).toHaveLength(2));
    expect(within(list).getAllByRole("link")[0]).toHaveTextContent("new and serious");
    expect(within(list).getAllByRole("link")[1]).toHaveAttribute("aria-current", "true");
  });

  it("keeps finished flags apart", async () => {
    show(state(), state().flags);
    await userEvent.click(await screen.findByRole("button", { name: "Finished (1)" }));
    const list = screen.getByRole("region", { name: "Flags by worker" });
    expect(within(list).getAllByRole("link")).toHaveLength(1);
    expect(within(list).getByText("Closed one")).toBeInTheDocument();
  });

  it("offers a search for a long list, with a way back when nothing matches", async () => {
    const many = Array.from({ length: 9 }, (_, i) => flag(i + 1, { worker_id: `W-0${i + 1}` }));
    show(state({ flags: many }), many);
    await userEvent.type(await screen.findByLabelText("Search flags"), "w-03");
    const list = screen.getByRole("region", { name: "Flags by worker" });
    expect(within(list).getAllByRole("link")).toHaveLength(1);
    await userEvent.type(screen.getByLabelText("Search flags"), "zzz");
    await userEvent.click(screen.getByRole("button", { name: "Clear the search" }));
    expect(within(list).getAllByRole("link")).toHaveLength(9);
  });

  it("explains an empty day", async () => {
    show(state({ flags: [], counts: {} }), []);
    expect(await title("Nothing left to handle")).toBeInTheDocument();
    expect(screen.getByText("No flags have been raised yet.")).toBeInTheDocument();
  });
});

describe("the whole app", () => {
  it("opens the flag in the address and goes on to the next one after a dismissal", async () => {
    signIn("supervisor");
    const flags = [...two];
    fakeApi({
      "GET /state": () => ({ body: state({ flags: [...flags] }) }),
      ...flagRoutes(two),
      "GET /flags/4": () => ({
        body: detail({
          flag: { ...detail().flag, ...flags[0] },
          next_statuses: flags[0]!.status === "OPEN" ? ["DISMISSED", "IN_REVIEW"] : [],
        }),
      }),
      "POST /flags/4/transition": () => {
        flags[0] = { ...flags[0]!, status: "DISMISSED" };
        return { body: detail({ flag: { ...detail().flag, ...flags[0] }, next_statuses: [] }) };
      },
    });
    window.location.hash = "#/flags/4";
    render(<App />);
    await userEvent.click(await screen.findByRole("button", { name: /Dismiss/ }));
    await userEvent.selectOptions(screen.getByLabelText(/Why is it not a problem/), "DEVICE_OR_NETWORK");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await userEvent.click(await screen.findByRole("button", { name: "Go to the next flag" }));
    await waitFor(() => expect(window.location.hash).toBe("#/flags/6"));
    expect(await title("No sync since 09:59")).toBeInTheDocument();
  });

  it("gives the manager the overview: what waits, who has what, and the child only they can compare", async () => {
    signIn("manager");
    const dup = flag(10, { worker_id: "W-08", team_id: "T-SOUTH", rule_id: "DUPLICATE_BENEFICIARY", flagged_sim: 1 });
    const gap = flag(11, { worker_id: "W-08", team_id: "T-SOUTH", rule_id: "COVERAGE_GAP", status: "IN_REVIEW" });
    const workers = [worker("W-02", { team_id: "T-NORTH" }), worker("W-08", { team_id: "T-SOUTH" })];
    fakeApi({
      "GET /state": {
        body: state({ user: { id: "M-1", name: "M", role: "manager" }, workers, flags: [dup, gap] }),
      },
      "GET /flags/10": {
        body: detail({
          flag: {
            ...detail().flag,
            ...dup,
            evidence: {
              beneficiary: "B-71",
              cycle: 1,
              deliveries: [
                { worker: "W-02", time: "08:54", household: "H-1" },
                { worker: "W-08", time: "14:20", household: "H-2" },
              ],
            },
          },
        }),
      },
    });
    window.location.hash = "#/today";
    render(<App />);
    expect(await title("1 flag is waiting, 1 being handled")).toBeInTheDocument();
    expect(await screen.findByText("W-02, North team")).toBeInTheDocument();
    const south = screen.getByRole("region", { name: "South team" });
    expect(within(south).getByRole("link", { name: /W-08, Same child twice/ })).toHaveAttribute("href", "#/flags/10");
    expect(screen.getByRole("link", { name: "Results" })).toBeInTheDocument();
    expect(screen.getByLabelText("Replay speed")).toBeInTheDocument();
  });

  it("takes the manager to the campaigns first, without the demo clock", async () => {
    signIn("manager");
    fakeApi({
      "GET /state": { body: state({ user: { id: "M-1", name: "M", role: "manager" } }) },
      "GET /campaigns": { body: { campaigns: [], hcm_taken: null, hcm_error: null } },
    });
    window.location.hash = "";
    render(<App />);
    expect(await title("Campaigns")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Campaigns" })).toHaveAttribute("aria-current", "page");
    expect(screen.queryByLabelText("Replay speed")).toBeNull();
  });

  it("sorts the team table by a column", async () => {
    signIn("supervisor");
    fakeApi({
      "GET /state": {
        body: state({ workers: [worker("W-01", { deliveries: 5 }), worker("W-02", { deliveries: 90 })] }),
      },
    });
    window.location.hash = "#/team";
    render(<App />);
    const table = await screen.findByRole("table");
    await userEvent.click(within(table).getByRole("button", { name: /Deliveries/ }));
    expect(within(table).getAllByRole("row")[1]).toHaveTextContent("W-02");
    expect(within(table).getByRole("columnheader", { name: /Deliveries/ })).toHaveAttribute("aria-sort", "descending");
  });
});
