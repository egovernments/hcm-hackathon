import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

let aiOn = false;
vi.mock("../src/services/ai.js", () => ({
  aiAnswers: (status) => status?.enabled === true,
  aiStatusQuery: { queryKey: ["ai-status"], queryFn: async () => ({ enabled: aiOn }), staleTime: Infinity, retry: false },
  askAi: (feature, body) => (feature === "dismiss" ? suggest(body) : askAi(feature, body)),
}));
const askAi = vi.fn(); // the comment check
const suggest = vi.fn(); // the dismiss suggestions
const { remember } = await import("../src/services/commentCheck.js");
const { TransitionDialog } = await import("../src/components/TransitionDialog.jsx");
const { FieldWatchService: S } = await import("../src/services/fieldwatch/FieldWatchService.js");

const FLAG = { id: 7, tenantId: "st", rowVersion: 3, context: {}, title: "Deliveries at unusual hours", ruleId: "R-HOURS-01", allowedActions: ["DISMISS", "CLOSE"] };

beforeEach(() => {
  sessionStorage.clear();
  aiOn = false;
  suggest.mockReset().mockResolvedValue({ reasons: {} });
  vi.spyOn(S, "me").mockResolvedValue({ userId: "u1" });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  askAi.mockReset();
});

function open(action) {
  const onClose = vi.fn();
  render(<QueryClientProvider client={new QueryClient()}><TransitionDialog flag={FLAG} action={action} onClose={onClose} /></QueryClientProvider>);
  return onClose;
}
const type = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const submit = () => fireEvent.submit(document.getElementById("fw-transition"));

test("a vague note is held back with a warning; the next press saves it anyway", async () => {
  aiOn = true;
  askAi.mockResolvedValue({ comments: [{ field: "note", verdict: "too_vague", reason: "Say what showed it was a GPS error." }] });
  const send = vi.spyOn(S, "transition").mockResolvedValue(FLAG);
  const onClose = open("DISMISS");
  await screen.findByText(/Claude checks that each comment fits/);
  fireEvent.click(screen.getByLabelText("GPS error"));
  type(/Note/, "ok");
  submit();
  await screen.findByText("Too vague.");
  expect(screen.getByText(/Say what showed it was a GPS error/)).toBeTruthy();
  expect(screen.getByLabelText(/Note/).getAttribute("aria-describedby")).toMatch(/-warn/);
  expect(send).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Dismiss anyway" })).toBeTruthy();

  submit();
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(send).toHaveBeenCalledWith(FLAG, {
    action: "DISMISS", reasonCode: "GPS_ERROR", comments: "ok",
    commentCheck: { warned: true, overridden: true, verdicts: ["too_vague"] },
  }, undefined);
  expect(askAi).toHaveBeenCalledTimes(1);
});

test("a dismissal rewritten after a warning says it was warned, not saved anyway", async () => {
  aiOn = true;
  askAi
    .mockResolvedValueOnce({ comments: [{ field: "note", verdict: "too_vague", reason: "Say what showed it was a GPS error." }] })
    .mockResolvedValueOnce({ comments: [{ field: "note", verdict: "fits", reason: "Names the evidence." }] });
  const send = vi.spyOn(S, "transition").mockResolvedValue(FLAG);
  const onClose = open("DISMISS");
  await screen.findByText(/Claude checks that each comment fits/);
  fireEvent.click(screen.getByLabelText("GPS error"));
  type(/Note/, "ok");
  submit();
  expect((await screen.findByText("Too vague.")).parentElement.textContent).toContain("AI Generated");
  type(/Note/, "The phone showed the same point for all 21 deliveries; the worker was at the school.");
  submit();
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(send.mock.calls[0][1].commentCheck).toEqual({ warned: true, overridden: false, verdicts: ["too_vague"] });
});

test("changing the comment clears the warning and checks it again", async () => {
  aiOn = true;
  askAi
    .mockResolvedValueOnce({ comments: [{ field: "outcome", verdict: "doesnt_fit", reason: "Say what changed for the early deliveries." }] })
    .mockResolvedValueOnce({ comments: [{ field: "outcome", verdict: "fits", reason: "" }] });
  const send = vi.spyOn(S, "transition").mockResolvedValue(FLAG);
  const onClose = open("CLOSE");
  type(/Outcome/, "Stock was recounted.");
  submit();
  await screen.findByText("Doesn't fit this flag.");
  type(/Outcome/, "The team lead moved the start to 05:30; no early deliveries since.");
  expect(screen.queryByText("Doesn't fit this flag.")).toBeNull();
  expect(screen.getByRole("button", { name: "Close" })).toBeTruthy();
  submit();
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(askAi).toHaveBeenCalledTimes(2);
  expect(send).toHaveBeenCalledTimes(1);
});

test("the same text as on another flag is caught without AI", async () => {
  remember("u1", 4, ["GPS jumped to the next ward"]);
  const send = vi.spyOn(S, "transition").mockResolvedValue(FLAG);
  open("DISMISS");
  await waitFor(() => expect(S.me).toHaveBeenCalled());
  fireEvent.click(screen.getByLabelText("GPS error"));
  type(/Note/, "gps jumped to the next ward.");
  submit();
  await screen.findByText("Used before.");
  expect(screen.getByText(/same text on flag #4/).textContent).not.toContain("AI Generated"); // found without Claude
  expect(askAi).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

test("a saved comment is remembered, so reusing it on another flag warns", async () => {
  vi.spyOn(S, "transition").mockResolvedValue(FLAG);
  const onClose = open("CLOSE");
  await waitFor(() => expect(S.me).toHaveBeenCalled());
  type(/Outcome/, "Retrained the worker on the sync button.");
  submit();
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  const { usedOn } = await import("../src/services/commentCheck.js");
  expect(usedOn("u1", 9, "Retrained the worker on the sync button")).toBe(7);
});

test("if Claude cannot answer, the step is saved anyway", async () => {
  aiOn = true;
  askAi.mockRejectedValue(new Error("Claude is not answering right now."));
  const send = vi.spyOn(S, "transition").mockResolvedValue(FLAG);
  const onClose = open("CLOSE");
  type(/Outcome/, "Retrained the worker on the sync button.");
  submit();
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(send).toHaveBeenCalledTimes(1);
});

const SUGGESTED = {
  suggestions: [{ label: "Early start agreed for the heat", code: "APPROVED_HOURS", why: "The 6 early deliveries may have been approved." }, { label: "Phone clock was wrong", code: "OTHER", why: "The time may be off." }],
  reasons: { GPS_ERROR: "A poor position would not change the time." },
};
const names = () => screen.getAllByRole("radio").map((r) => r.closest("label").textContent);

test("the base reasons come first, Claude's for the flag below them, and none is chosen", async () => {
  aiOn = true;
  let answer;
  suggest.mockReturnValue(new Promise((r) => { answer = r; }));
  open("DISMISS");
  expect(await screen.findByText(/Claude is looking for reasons/)).toBeTruthy();
  const base = ["Recorded later in bulk", "GPS error", "Threshold too strict", "Other"];
  expect(names()).toEqual(base); // the person need not wait
  answer(SUGGESTED);
  await screen.findByRole("radio", { name: "Phone clock was wrong" });
  expect(names()).toEqual([...base, "Early start agreed for the heat", "Phone clock was wrong"]);
  expect(screen.getAllByRole("radio").some((r) => r.checked)).toBe(false);
  expect(screen.getAllByText("AI Generated")).toHaveLength(1);
  fireEvent.click(screen.getByRole("radio", { name: "Early start agreed for the heat" }));
  expect(screen.getByText("The 6 early deliveries may have been approved.")).toBeTruthy();
  expect(screen.getByText(/Saved as “Approved extra hours”/)).toBeTruthy();
  expect(screen.getByRole("textbox").value).toBe("");
  fireEvent.click(screen.getByRole("radio", { name: "GPS error" }));
  expect(screen.getByText("A poor position would not change the time.")).toBeTruthy();
  expect(screen.queryByText("The 6 early deliveries may have been approved.")).toBeNull();
});

test("one of Claude's reasons is saved as the engine's reason, with its words before the note", async () => {
  aiOn = true;
  suggest.mockResolvedValue(SUGGESTED);
  askAi.mockResolvedValue({ comments: [{ field: "note", verdict: "fits", reason: "" }] });
  const send = vi.spyOn(S, "transition").mockResolvedValue(FLAG);
  const onClose = open("DISMISS");
  fireEvent.click(await screen.findByRole("radio", { name: "Early start agreed for the heat" }));
  type(/^Note/, "x".repeat(490));
  submit();
  expect(await screen.findByText(/Shorten the note by 23 characters/)).toBeTruthy();
  expect(send).not.toHaveBeenCalled();
  type(/^Note/, "Team lead agreed a 04:30 start.");
  submit();
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(send).toHaveBeenCalledWith(FLAG, { action: "DISMISS", reasonCode: "APPROVED_HOURS", comments: "Early start agreed for the heat. Team lead agreed a 04:30 start." }, undefined);
  expect(askAi.mock.calls[0][1]).toMatchObject({ choices: { reason: "Early start agreed for the heat" }, comments: [{ text: "Team lead agreed a 04:30 start." }] });
});

test("without Claude's reasons all seven fixed ones are offered", async () => {
  aiOn = true;
  suggest.mockRejectedValue(new Error("Claude is not answering."));
  open("DISMISS");
  await waitFor(() => expect(names()).toHaveLength(7));
  expect(screen.queryByText("Reasons for this flag")).toBeNull();
});

test("Other needs no note either, and shows nothing written by Claude", async () => {
  aiOn = true;
  suggest.mockResolvedValue({ reasons: { GPS_ERROR: "Unlikely." } });
  const send = vi.spyOn(S, "transition").mockResolvedValue(FLAG);
  const onClose = open("DISMISS");
  await waitFor(() => expect(suggest).toHaveBeenCalled());
  await new Promise((r) => setTimeout(r));
  fireEvent.click(screen.getByRole("radio", { name: "Other" }));
  expect(screen.getByText(/A harmless cause that no other reason covers/)).toBeTruthy();
  expect(screen.getByRole("textbox").value).toBe("");
  submit();
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(send).toHaveBeenCalledWith(FLAG, { action: "DISMISS", reasonCode: "OTHER" }, undefined);
});

test("if Claude fails, a reason alone still dismisses the flag", async () => {
  aiOn = true;
  suggest.mockRejectedValue(new Error("Claude is not answering right now."));
  const send = vi.spyOn(S, "transition").mockResolvedValue(FLAG);
  const onClose = open("DISMISS");
  await waitFor(() => expect(suggest).toHaveBeenCalled());
  fireEvent.click(screen.getByLabelText("GPS error"));
  expect(screen.getByText("The phone's position was wrong or poor.")).toBeTruthy();
  expect(screen.queryByText("AI Generated")).toBeNull();
  submit();
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(send).toHaveBeenCalledWith(FLAG, { action: "DISMISS", reasonCode: "GPS_ERROR" }, undefined);
});
