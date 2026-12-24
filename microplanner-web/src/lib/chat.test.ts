import { describe, expect, it } from "vitest";
import type { ProposedChange } from "../api/types";
import { makeProposedChange, makeRate, makeTried } from "../test/fixtures";
import {
  afterMaking,
  afterUndoing,
  asTurns,
  fits,
  NOTHING_DECIDED,
  offerState,
  proposalWords,
  splitTotals,
  type Exchange,
} from "./chat";

const inBeta = { location_id: "loc_b", area: "HA Beta" };
const proposal = (...changes: Partial<ProposedChange>[]) => ({
  changes: changes.map(makeProposedChange),
  totals: makeTried().totals,
});
const exchange = (question: string, ...proposals: ReturnType<typeof proposal>[]): Exchange => ({
  question,
  answer: { text: `About ${question}`, looked_at: [], proposals, by_ai: true },
  basis: [],
});

describe("what can be done with a change", () => {
  it("can be made, then taken back, then made again; the others wait", () => {
    const made = afterMaking("0.0", NOTHING_DECIDED);
    expect([offerState("0.0", [], made), offerState("0.1", [], made)]).toEqual(["made", "outdated"]);
    const undone = afterUndoing("0.0", made);
    expect([offerState("0.0", [], undone), offerState("0.1", [], undone)]).toEqual(["open", "open"]);
  });

  it("only the last one made can be taken back", () => {
    const both = afterMaking("1.0", afterMaking("0.0", NOTHING_DECIDED));
    expect([offerState("0.0", [], both), offerState("1.0", ["0.0"], both)]).toEqual(["kept", "made"]);
  });

  it("needs the figures it starts from", () => {
    const rates = [makeRate("people_per_net", 2)];
    expect(fits(rates, proposal({}, inBeta), "before")).toBe(true);
    expect(fits(rates, proposal({}), "value")).toBe(false);
    const own = { ...makeRate("people_per_net", 1.5), location_id: "loc_b" };
    expect(fits([...rates, own], proposal(inBeta), "before")).toBe(false);
    expect(fits([], proposal({}), "before")).toBe(false);
  });
});

describe("the words of a change", () => {
  it.each([
    [[{}], ["10% more nets for the whole plan"]],
    [[{}, { ...inBeta, before: 1.65 }], ["10% more nets for the whole plan"]],
    [
      [{}, { ...inBeta, more_nets_percent: -5 }],
      ["10% more nets for the whole plan", "5% fewer nets in HA Beta"],
    ],
    [
      [{ key: "agent_day_cost", unit: "money", more_nets_percent: null, before: 8, value: 6, ...inBeta }],
      [expect.stringMatching(/ in HA Beta: \$8 → \$6$/)],
    ],
  ])("%#", (changes, words) => expect(proposalWords(proposal(...changes), "USD")).toEqual(words));

  it("the cost and the nets come first, the rest after them", () => {
    const { main, rest } = splitTotals(makeTried().totals);
    expect(main.map((t) => t.field)).toEqual(["total_cost"]);
    expect(rest.map((t) => t.field)).toEqual(["trips", "transport_cost"]);
    expect(splitTotals(rest).rest).toEqual([]);
  });
});

it("the server hears the last ten turns and what became of their changes", () => {
  const all = Array.from({ length: 11 }, (_, n) => exchange(`${n}`));
  all[10] = exchange("Compare", proposal({}), proposal({ more_nets_percent: 5 }), proposal({ more_nets_percent: 15 }));
  const turns = asTurns(all, { made: ["10.1"], undone: ["10.0"] }, null);
  expect(turns).toHaveLength(10);
  expect(turns[0]).toEqual({ question: "1", answer: "About 1", changes: [] });
  expect(turns[9]?.changes.map((c) => c.state)).toEqual(["undone", "made", "open"]);
});
