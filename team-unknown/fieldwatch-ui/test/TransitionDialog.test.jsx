import { afterEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TransitionDialog } from "../src/components/TransitionDialog.jsx";
import { FieldWatchService as S } from "../src/services/fieldwatch/FieldWatchService.js";
import { ApiError } from "../src/services/errors.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const FLAG = { id: 7, tenantId: "st", rowVersion: 3, context: {}, ruleId: "R-RATE-01", allowedActions: ["CONFIRM", "RECORD_ACTION", "CLOSE", "DISMISS"] };

function open(action) {
  const qc = new QueryClient();
  const reload = vi.spyOn(qc, "invalidateQueries");
  const onClose = vi.fn();
  vi.spyOn(S, "replay").mockResolvedValue({ now: Date.parse("2026-06-13T20:00:00Z") }); // already 14 June in India
  render(<QueryClientProvider client={qc}><TransitionDialog flag={FLAG} action={action} onClose={onClose} /></QueryClientProvider>);
  return { reload, onClose };
}
const type = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const submit = () => fireEvent.submit(document.getElementById("fw-transition"));

test.each([
  ["RECORD_ACTION", () => fireEvent.click(screen.getByLabelText("Visit")), {}, { action_type: "VISIT", action_due: "2026-06-14" }],
  ["DISMISS", () => { fireEvent.click(screen.getByLabelText("GPS error")); type(/Note/, "Checked"); }, { reasonCode: "GPS_ERROR", comments: "Checked" }, undefined],
])("%s asks for its field and sends the flag's row version", async (action, fill, workflow, context) => {
  const send = vi.spyOn(S, "transition").mockResolvedValue(FLAG);
  const { onClose } = open(action);
  submit();
  expect(send).not.toHaveBeenCalled();
  expect(screen.getAllByText(/is required/).length).toBeGreaterThan(0);
  fill();
  if (action === "RECORD_ACTION") await waitFor(() => expect(screen.getByLabelText(/Finish by/).value).toBe("2026-06-14"));
  submit();
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  // The whole flag goes to the service, which sends only its key (id, tenantId, rowVersion).
  expect(send).toHaveBeenCalledWith(FLAG, { action, ...workflow }, context);
});

test.each([["CONFIRM", "finding", /What you found/], ["CLOSE", "outcome", /Outcome/]].flatMap(([action, field, label]) => [
  [action, "what is typed is sent", label, "Entered together", {}, { [field]: "Entered together" }],
  [action, "an empty text is sent as no details, because the engine needs one", label, "", {}, { [field]: "No details added." }],
  [action, "an empty text leaves an earlier one alone", label, "", { [field]: "Seen on the visit" }, undefined],
]))("%s needs no text: %s", async (action, _, label, text, before, context) => {
  const send = vi.spyOn(S, "transition").mockResolvedValue(FLAG);
  const flag = { ...FLAG, context: before };
  render(<QueryClientProvider client={new QueryClient()}><TransitionDialog flag={flag} action={action} onClose={() => {}} /></QueryClientProvider>);
  if (text || before[Object.keys(before)[0]]) type(label, text);
  submit();
  await waitFor(() => expect(send).toHaveBeenCalledWith(flag, { action }, context));
});

test.each([["another date is kept", "2026-06-20", { action_type: "VISIT", action_due: "2026-06-20" }], ["a cleared date stays empty", "", { action_type: "VISIT" }]])("the finish date starts at today; %s", async (_, date, context) => {
  const send = vi.spyOn(S, "transition").mockResolvedValue(FLAG);
  open("RECORD_ACTION");
  await waitFor(() => expect(screen.getByLabelText(/Finish by/).value).toBe("2026-06-14"));
  fireEvent.click(screen.getByLabelText("Visit"));
  type(/Finish by/, date);
  submit();
  await waitFor(() => expect(send).toHaveBeenCalledWith(FLAG, { action: "RECORD_ACTION" }, context));
});

test("without a replay the engine's own time gives the date", async () => {
  vi.spyOn(S, "metrics").mockResolvedValue({ asOf: Date.parse("2026-06-15T06:00:00Z") });
  const qc = new QueryClient();
  vi.spyOn(S, "replay").mockRejectedValue(new ApiError(404, { code: "INVALID", message: "There is no such call." }));
  render(<QueryClientProvider client={qc}><TransitionDialog flag={FLAG} action="RECORD_ACTION" onClose={() => {}} /></QueryClientProvider>);
  await waitFor(() => expect(screen.getByLabelText(/Finish by/).value).toBe("2026-06-15"));
});

test("a stale flag is reloaded, and the typed text is kept", async () => {
  vi.spyOn(S, "transition").mockRejectedValue(new ApiError(400, { code: "MISMATCHED_ROW_VERSION", message: "Reload it." }));
  const { reload, onClose } = open("CONFIRM");
  type(/What you found/, "My text");
  submit();
  await screen.findByText(/Someone else changed this flag first/);
  expect(reload).toHaveBeenCalledWith({ queryKey: ["flag", "7"] });
  expect(screen.getByLabelText(/What you found/).value).toBe("My text");
  expect(onClose).not.toHaveBeenCalled();
});

test.each([["CONFIRM", /What you found/], ["CLOSE", /Outcome/], ["DISMISS", /Note/]])("%s has one text box, which asks not to type names or phone numbers", (action, label) => {
  open(action);
  expect(screen.getAllByRole("textbox")).toEqual([screen.getByLabelText(label)]);
  expect(screen.getAllByText(/Do not type names or phone numbers\./)).toHaveLength(1);
});
