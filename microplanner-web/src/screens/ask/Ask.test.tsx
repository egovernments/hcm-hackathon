import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiError } from "../../api/client";
import type { AssistantAnswer, MicroplanStatus } from "../../api/types";
import { PlanMasterData } from "../../components/Currency";
import { makeMasterData, makePlan, makeTried } from "../../test/fixtures";
import { Ask } from "./Ask";

const GAP = "Which areas have the biggest gap?";
const BUFFER = "Add 10% buffer stock";

function makeAnswer(overrides: Partial<AssistantAnswer> = {}): AssistantAnswer {
  return {
    text: "The largest first:\n- HA Beta: +22.1%\n- HA Alpha: +12%",
    looked_at: ["the comparison with other sources"],
    proposal: null,
    by_ai: true,
    ...overrides,
  };
}

const change = { key: "people_per_net", location_id: null, value: 1.8181 };
const buffer = makeAnswer({
  text: "That is the buffer.",
  proposal: { what: "10% more nets, the whole plan: 2 → 1.818", changes: [change], totals: makeTried().totals },
});

async function open(status: MicroplanStatus = "issue_review") {
  const user = userEvent.setup();
  const onChange = vi.fn().mockResolvedValue(undefined);
  render(
    <PlanMasterData.Provider value={makeMasterData()}>
      <Ask plan={makePlan({ status })} onChange={onChange} />
    </PlanMasterData.Provider>,
  );
  await user.click(screen.getByRole("button", { name: "Ask" }));
  return { user, onChange, panel: within(screen.getByRole("dialog", { name: "Ask about this plan" })) };
}

afterEach(() => vi.restoreAllMocks());

describe("Ask about this plan", () => {
  it("shows the answer as text and list, with what was looked at", async () => {
    vi.spyOn(api, "ask").mockResolvedValue(makeAnswer());
    const { user, panel } = await open();
    await user.click(panel.getByRole("button", { name: GAP }));
    expect((await panel.findAllByRole("listitem")).map((l) => l.textContent)).toEqual([
      "HA Beta: +22.1%",
      "HA Alpha: +12%",
    ]);
    expect(panel.getByText(/Looked at the comparison with other sources/)).toBeInTheDocument();
    expect(panel.queryByRole("button", { name: "Make this change" })).not.toBeInTheDocument();
  });

  it("sends what was said before, and keeps it when the panel is closed", async () => {
    const ask = vi.spyOn(api, "ask").mockResolvedValue(makeAnswer({ text: "HA Beta." }));
    const { user, panel } = await open();
    await user.click(panel.getByRole("button", { name: GAP }));
    await panel.findByText("HA Beta.");
    await user.click(panel.getByRole("button", { name: "Close" }));
    await user.click(screen.getByRole("button", { name: "Ask" }));
    await user.type(screen.getByLabelText("Your question"), "Why?{Enter}");
    expect(ask).toHaveBeenLastCalledWith("mp_test", "Why?", [{ question: GAP, answer: "HA Beta." }]);
  });

  it("makes a change only when the user confirms it", async () => {
    vi.spyOn(api, "ask").mockResolvedValue(buffer);
    const apply = vi.spyOn(api, "applyRates").mockResolvedValue(makeTried().totals);
    const { user, panel, onChange } = await open();
    await user.click(panel.getByRole("button", { name: BUFFER }));
    const card = within(await panel.findByRole("group", { name: "The change" }));
    expect(card.getByText(/Transport trips: 12 → 2/)).toBeInTheDocument();
    expect(apply).not.toHaveBeenCalled();
    await user.click(card.getByRole("button", { name: "Make this change" }));
    expect(apply).toHaveBeenCalledWith("mp_test", [change], BUFFER);
    expect(await card.findByText(/Your plan has these numbers now/)).toBeInTheDocument();
    expect(onChange).toHaveBeenCalledOnce();
  });

  it("can leave a change, and an older one can't be made any more", async () => {
    vi.spyOn(api, "ask").mockResolvedValue(buffer);
    const apply = vi.spyOn(api, "applyRates");
    const { user, panel } = await open();
    await user.click(panel.getByRole("button", { name: BUFFER }));
    await panel.findByText("That is the buffer.");
    await user.click(panel.getByRole("button", { name: BUFFER }));
    expect(await panel.findAllByText("That is the buffer.")).toHaveLength(2);
    await user.click(panel.getByRole("button", { name: "Leave it" }));
    expect(panel.getByText("Left as it was.")).toBeInTheDocument();
    expect(panel.queryByRole("button", { name: "Make this change" })).not.toBeInTheDocument();
    expect(apply).not.toHaveBeenCalled();
  });

  it("keeps the question when it could not be answered", async () => {
    vi.spyOn(api, "ask").mockRejectedValue(new ApiError(0, "Cannot reach the microplanner API."));
    const { user, panel } = await open();
    await user.type(panel.getByLabelText("Your question"), "How many nets?{Enter}");
    expect(await panel.findByRole("alert")).toHaveTextContent("Cannot reach");
    expect(panel.getByLabelText("Your question")).toHaveValue("How many nets?");
  });

  it("says when the AI was not there, and offers no change for a final plan", async () => {
    vi.spyOn(api, "ask").mockResolvedValue(makeAnswer({ by_ai: false }));
    const { user, panel } = await open("final");
    expect(panel.queryByRole("button", { name: BUFFER })).not.toBeInTheDocument();
    await user.click(panel.getByRole("button", { name: GAP }));
    expect(await panel.findByText(/Answered without AI/)).toBeInTheDocument();
  });
});
