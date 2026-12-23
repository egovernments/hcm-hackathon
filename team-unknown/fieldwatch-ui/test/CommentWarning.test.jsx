import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

let aiOn = false;
vi.mock("../src/services/ai.js", () => ({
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
  await screen.findByText("Too vague.");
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
  expect(screen.getByText(/same text on flag #4/)).toBeTruthy();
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

test("only the chosen reason's detail shows, and choosing it leaves the note alone", async () => {
  aiOn = true;
  suggest.mockResolvedValue({ reasons: {
    APPROVED_HOURS: "The 6 early deliveries may have been approved.",
    GPS_ERROR: "A poor position would not change the time.",
  } });
  open("DISMISS");
  await waitFor(() => expect(suggest).toHaveBeenCalled());
  await new Promise((r) => setTimeout(r));
  expect(screen.getAllByRole("radio").some((r) => r.checked)).toBe(false);
  expect(screen.getAllByText("AI Generated")).toHaveLength(1);
  const note = () => screen.getByRole("textbox").value;
  fireEvent.click(screen.getByRole("radio", { name: "Approved extra hours" }));
  expect(screen.getByText("The 6 early deliveries may have been approved.")).toBeTruthy();
  expect(screen.getAllByText("AI Generated")).toHaveLength(1);
  expect(note()).toBe("");
  type(/^Note/, "Team lead agreed a 04:30 start.");
  fireEvent.click(screen.getByRole("radio", { name: "GPS error" }));
  expect(screen.getByText("A poor position would not change the time.")).toBeTruthy();
  expect(screen.queryByText("The 6 early deliveries may have been approved.")).toBeNull();
  expect(note()).toBe("Team lead agreed a 04:30 start.");
});

test("Other needs a note and shows nothing written by Claude", async () => {
  aiOn = true;
  askAi.mockResolvedValue({ comments: [{ field: "note", verdict: "fits", reason: "" }] });
  suggest.mockResolvedValue({ reasons: { GPS_ERROR: "Unlikely." } });
  const send = vi.spyOn(S, "transition").mockResolvedValue(FLAG);
  const onClose = open("DISMISS");
  await waitFor(() => expect(suggest).toHaveBeenCalled());
  await new Promise((r) => setTimeout(r));
  fireEvent.click(screen.getByRole("radio", { name: "Other" }));
  expect(screen.getByText(/A harmless cause that no other reason covers/)).toBeTruthy();
  expect(screen.getByRole("textbox").value).toBe("");
  submit();
  await screen.findByText("Note is required.");
  expect(send).not.toHaveBeenCalled();
  // Another reason does not need it.
  fireEvent.click(screen.getByRole("radio", { name: "GPS error" }));
  expect(screen.queryByText("Note is required.")).toBeNull();
  fireEvent.click(screen.getByRole("radio", { name: "Other" }));
  type(/^Note/, "The phone clock was a day behind.");
  submit();
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(send).toHaveBeenCalledWith(FLAG, { action: "DISMISS", reasonCode: "OTHER", comments: "The phone clock was a day behind." }, undefined);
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
