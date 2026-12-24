import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, ApiError } from "../../api/client";
import type { AssistantAnswer, MicroplanStatus, Proposal } from "../../api/types";
import { PlanMasterData } from "../../components/Currency";
import { makeMasterData, makePlan, makeProposedChange, makeRate, makeTried } from "../../test/fixtures";
import { Ask } from "./Ask";

const GAP = "Which areas have the biggest gap?";
const BUFFER = "Add 10% buffer stock";
const MAKE = { name: "Make this change" };

function makeAnswer(overrides: Partial<AssistantAnswer> = {}): AssistantAnswer {
  return {
    text: "The largest first:\n- HA Beta: +22.1%\n- HA Alpha: +12%",
    looked_at: ["the comparison with other sources"],
    proposals: [],
    by_ai: true,
    ...overrides,
  };
}

const buffer = (percent: number, value: number): Proposal => ({
  changes: [makeProposedChange({ more_nets_percent: percent, value })],
  totals: makeTried().totals,
});
const ten = makeAnswer({ text: "That is the buffer.", proposals: [buffer(10, 1.8181)] });

async function open(status: MicroplanStatus = "issue_review") {
  const user = userEvent.setup();
  const onChange = vi.fn().mockResolvedValue(undefined);
  render(
    <PlanMasterData.Provider value={makeMasterData()}>
      <Ask plan={makePlan({ status })} onChange={onChange} />
    </PlanMasterData.Provider>,
  );
  const reopen = async () => {
    await user.click(screen.getByRole("button", { name: "Close" }));
    await user.click(screen.getByRole("button", { name: "Ask" }));
  };
  const send = (question: string) => user.type(screen.getByLabelText("Your question"), `${question}{Enter}`);
  await user.click(screen.getByRole("button", { name: "Ask" }));
  return { user, onChange, reopen, send, panel: within(screen.getByRole("dialog", { name: "Ask about this plan" })) };
}

/** An answer that comes when the test says so. */
function slowAnswer() {
  let arrive: (answer: AssistantAnswer) => void = () => undefined;
  const ask = vi.spyOn(api, "ask").mockReturnValue(new Promise((resolve) => (arrive = resolve)));
  return { ask, arrive: (answer: AssistantAnswer) => arrive(answer) };
}

beforeEach(() => {
  let now = 2; // the plan's figure
  vi.spyOn(api, "rates").mockImplementation(() => Promise.resolve([makeRate("people_per_net", now)]));
  vi.spyOn(api, "applyRates").mockImplementation((_, [change]) => {
    now = change?.value ?? 2;
    return Promise.resolve(makeTried().totals);
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("the conversation", () => {
  it("shows the answer as text and list, with what was looked at", async () => {
    vi.spyOn(api, "ask").mockResolvedValue(makeAnswer());
    const { user, panel } = await open();
    await user.click(panel.getByRole("button", { name: GAP }));
    expect((await panel.findAllByRole("listitem")).map((l) => l.textContent)).toEqual([
      "HA Beta: +22.1%",
      "HA Alpha: +12%",
    ]);
    expect(panel.getByText(/Looked at the comparison with other sources/)).toBeInTheDocument();
    expect(panel.queryByRole("button", MAKE)).not.toBeInTheDocument();
  });

  it("sends what was said before", async () => {
    const ask = vi.spyOn(api, "ask").mockResolvedValue(ten);
    const { panel, send } = await open();
    await send(BUFFER);
    await panel.findByText("That is the buffer.");
    await send("Why?");
    const change = { what: "10% more nets for the whole plan", state: "open" };
    expect(ask).toHaveBeenLastCalledWith("mp_test", "Why?", [
      { question: BUFFER, answer: "That is the buffer.", changes: [change] },
    ]);
  });

  it("loses nothing when the panel is closed: not the text, not the question, not its answer", async () => {
    const { arrive } = slowAnswer();
    const { user, reopen, send } = await open();
    await send("How many nets?");
    await user.type(screen.getByLabelText("Your question"), "And ba");
    await reopen();
    expect(screen.getByLabelText("Your question")).toHaveValue("And ba");
    expect(screen.getByText("How many nets?")).toBeInTheDocument();
    expect(screen.getByText("Looking at your plan…")).toBeInTheDocument();
    arrive(makeAnswer({ text: "2,141 nets." }));
    expect(await screen.findByText("2,141 nets.")).toBeInTheDocument();
  });

  it("asks one question at a time, and not an empty one", async () => {
    const { ask } = slowAnswer();
    const { panel, send } = await open();
    await send("   ");
    expect(ask).not.toHaveBeenCalled();
    await send("One");
    await send("Two");
    expect(ask).toHaveBeenCalledOnce();
    expect(panel.getByLabelText("Your question")).toHaveValue("Two");
  });

  it("does not send while a word is being composed, or for a new line", async () => {
    const { ask } = slowAnswer();
    const { user, panel } = await open();
    const field = panel.getByLabelText("Your question");
    await user.type(field, "One{Shift>}{Enter}{/Shift}two");
    expect(field).toHaveValue("One\ntwo");
    fireEvent.keyDown(field, { key: "Enter", isComposing: true });
    expect(ask).not.toHaveBeenCalled();
  });

  it("can be stopped: the question comes back, a late answer does not", async () => {
    const { arrive } = slowAnswer();
    const { user, panel, send } = await open();
    await send("How many nets?");
    await user.click(panel.getByRole("button", { name: "Stop" }));
    arrive(makeAnswer({ text: "Too late." }));
    await waitFor(() => expect(panel.getByLabelText("Your question")).toHaveValue("How many nets?"));
    expect(panel.queryByText("Too late.")).not.toBeInTheDocument();
  });

  it("keeps a question that could not be answered, also an example", async () => {
    vi.spyOn(api, "ask").mockRejectedValue(new ApiError(0, "Cannot reach the microplanner API."));
    const { user, panel } = await open();
    await user.click(panel.getByRole("button", { name: GAP }));
    expect(await panel.findByRole("alert")).toHaveTextContent("Cannot reach");
    expect(panel.getByLabelText("Your question")).toHaveValue(GAP);
  });

  it("can start over", async () => {
    vi.spyOn(api, "ask").mockResolvedValue(makeAnswer({ text: "HA Beta." }));
    const { user, panel, send } = await open();
    await send("Where?");
    await panel.findByText("HA Beta.");
    await user.click(panel.getByRole("button", { name: "Start over" }));
    expect(panel.queryByText("HA Beta.")).not.toBeInTheDocument();
    expect(panel.getByRole("button", { name: GAP })).toBeInTheDocument();
  });

  it("says when the AI was not there, and offers no change for a final plan", async () => {
    vi.spyOn(api, "ask").mockResolvedValue({ ...ten, by_ai: false });
    const { user, panel } = await open("final");
    expect(panel.queryByRole("button", { name: BUFFER })).not.toBeInTheDocument();
    await user.click(panel.getByRole("button", { name: GAP }));
    expect(await panel.findByText(/Answered without AI/)).toBeInTheDocument();
    expect(panel.queryByRole("button", MAKE)).not.toBeInTheDocument();
  });
});

describe("a change", () => {
  it("is made only when the user confirms it, and can be taken back", async () => {
    vi.spyOn(api, "ask").mockResolvedValue(ten);
    const { user, panel, send, onChange, reopen } = await open();
    await send(BUFFER);
    const card = await panel.findByRole("group", { name: "10% more nets for the whole plan" });
    expect(within(card).getByText(/^Total cost: /)).toBeInTheDocument();
    expect(api.applyRates).not.toHaveBeenCalled();

    await user.click(within(card).getByRole("button", MAKE));
    const figure = { key: "people_per_net", location_id: null };
    expect(await panel.findByText(/Your plan has these numbers now/)).toBeInTheDocument();
    expect(api.applyRates).toHaveBeenCalledWith("mp_test", [{ ...figure, value: 1.8181 }], BUFFER);
    expect(onChange).toHaveBeenCalledOnce();

    await reopen();
    expect(screen.queryByRole("button", MAKE)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByText("Taken back.")).toBeInTheDocument();
    expect(api.applyRates).toHaveBeenLastCalledWith("mp_test", [{ ...figure, value: 2 }], expect.any(String));
    expect(screen.getByRole("button", MAKE)).toBeInTheDocument();
  });

  it("can still be made after another question", async () => {
    vi.spyOn(api, "ask")
      .mockResolvedValueOnce(ten)
      .mockResolvedValue(makeAnswer({ text: "Press the button." }));
    const { panel, send } = await open();
    await send(BUFFER);
    await panel.findByText("That is the buffer.");
    await send("Yes, do it");
    await panel.findByText("Press the button.");
    expect(panel.getByRole("button", MAKE)).toBeInTheDocument();
  });

  it("is one of several alternatives: with one made, the others wait", async () => {
    vi.spyOn(api, "ask").mockResolvedValue(makeAnswer({ proposals: [buffer(5, 1.9047), buffer(10, 1.8181)] }));
    const { user, panel, send } = await open();
    await send("Compare 5% and 10%");
    await user.click((await panel.findAllByRole("button", MAKE))[0]!);
    expect(await panel.findByText(/The plan has changed since/)).toBeInTheDocument();
    expect(panel.queryByRole("button", MAKE)).not.toBeInTheDocument();
    await user.click(panel.getByRole("button", { name: "Undo" }));
    expect(await panel.findAllByRole("button", MAKE)).toHaveLength(2);
  });

  it("is not made on top of a figure that was changed elsewhere", async () => {
    vi.spyOn(api, "ask").mockResolvedValue(ten);
    vi.spyOn(api, "rates").mockResolvedValue([makeRate("people_per_net", 1.5)]);
    const { user, panel, send } = await open();
    await send(BUFFER);
    await user.click(await panel.findByRole("button", MAKE));
    expect(await panel.findByRole("alert")).toHaveTextContent("changed in the meantime");
    expect(api.applyRates).not.toHaveBeenCalled();
  });
});
