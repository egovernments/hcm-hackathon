import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { FlagRow } from "../api/types";
import { LiveProvider } from "../live";
import { SessionProvider } from "../session";
import { fakeApi, type Reply } from "../test/fakeApi";
import { detail, flag, state, worker } from "../test/fixtures";
import { ManagerHome } from "./ManagerHome";

const workers = [worker("W-04", { team_id: "T-North" }), worker("W-08", { team_id: "T-South" })];
const double = (id: number, other: string, over: Partial<FlagRow> = {}) => ({
  row: flag(id, { worker_id: "W-08", team_id: "T-South", rule_id: "DUPLICATE_BENEFICIARY", ...over }),
  evidence: {
    beneficiary: `B-${id}`,
    deliveries: [
      { worker: "W-08", time: "10:00", household: "H-1" },
      { worker: other, time: "11:00", household: "H-2" },
    ],
  },
});

async function show(doubles: ReturnType<typeof double>[], others: FlagRow[] = []) {
  window.sessionStorage.setItem(
    "niramaya.session",
    JSON.stringify({ token: "t", user: { id: "M-1", name: "M", role: "manager" } }),
  );
  fakeApi({
    "GET /state": { body: state({ workers, flags: [...doubles.map((d) => d.row), ...others] }) },
    ...Object.fromEntries(
      doubles.map((d): [string, Reply] => [
        `GET /flags/${d.row.id}`,
        { body: detail({ flag: { ...detail().flag, ...d.row, evidence: d.evidence } }) },
      ]),
    ),
  });
  render(
    <SessionProvider>
      <LiveProvider pollMs={100000}>
        <ManagerHome />
      </LiveProvider>
    </SessionProvider>,
  );
  return within(await screen.findByRole("region", { name: "Recorded by two teams" }));
}

describe("ManagerHome", () => {
  it("shows only a child recorded by two different teams", async () => {
    const card = await show([double(1, "W-04"), double(2, "W-08")]);
    expect(await card.findByText(/Child B-1 was recorded/)).toBeInTheDocument();
    expect(card.queryByText(/Child B-2/)).toBeNull();
  });

  it("says finished flags are left out instead of claiming there are none at all", async () => {
    const card = await show([double(1, "W-04", { status: "DISMISSED" })]);
    expect(await card.findByText(/Finished flags are not included/)).toBeInTheDocument();
    expect(card.queryByText(/Child B-1/)).toBeNull();
  });

  it("says so when there are more flags than it checks", async () => {
    const card = await show(Array.from({ length: 12 }, (_, i) => double(i + 1, "W-08")));
    expect(await card.findByText(/Only the first 10 of 12/)).toBeInTheDocument();
  });

  it("does not count started flags as waiting", async () => {
    await show([], [flag(20, { status: "OPEN" }), flag(21, { status: "IN_REVIEW" })]);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("1 flag is waiting, 1 being handled");
  });
});
