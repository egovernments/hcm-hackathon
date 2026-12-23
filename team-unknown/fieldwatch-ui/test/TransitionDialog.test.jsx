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
  render(<QueryClientProvider client={qc}><TransitionDialog flag={FLAG} action={action} onClose={onClose} /></QueryClientProvider>);
  return { reload, onClose };
}
const type = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const submit = () => fireEvent.submit(document.getElementById("fw-transition"));

test.each([
  ["CONFIRM", () => type(/What you found/, "Entered together"), {}, { finding: "Entered together" }],
  ["RECORD_ACTION", () => fireEvent.click(screen.getByLabelText("Visit")), {}, { action_type: "VISIT" }],
  ["CLOSE", () => type(/Outcome/, "Done"), {}, { outcome: "Done" }],
  ["DISMISS", () => { fireEvent.click(screen.getByLabelText("GPS error")); type(/Note/, "Checked"); }, { reasonCode: "GPS_ERROR", comments: "Checked" }, undefined],
])("%s asks for its field and sends the flag's row version", async (action, fill, workflow, context) => {
  const send = vi.spyOn(S, "transition").mockResolvedValue(FLAG);
  const { onClose } = open(action);
  submit();
  expect(send).not.toHaveBeenCalled();
  expect(screen.getAllByText(/is required/).length).toBeGreaterThan(0);
  fill();
  submit();
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  // The whole flag goes to the service, which sends only its key (id, tenantId, rowVersion).
  expect(send).toHaveBeenCalledWith(FLAG, { action, ...workflow }, context);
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
