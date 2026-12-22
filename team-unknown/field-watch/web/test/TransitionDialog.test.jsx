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

const FLAG = { id: 7, row_version: 3, context: {}, rule: { id: "R-RATE-01" }, allowed_actions: ["CONFIRM", "RECORD_ACTION", "CLOSE", "DISMISS"] };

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
  ["CONFIRM", () => type(/What you found/, "Entered together"), { context: { finding: "Entered together" } }],
  ["RECORD_ACTION", () => fireEvent.click(screen.getByLabelText("Visit")), { context: { action_type: "VISIT" } }],
  ["CLOSE", () => type(/Outcome/, "Done"), { context: { outcome: "Done" } }],
  ["DISMISS", () => { fireEvent.click(screen.getByLabelText("GPS error")); type(/Note/, "Checked"); }, { reason_code: "GPS_ERROR", note: "Checked" }],
])("%s asks for its field and sends the row version", async (action, fill, fields) => {
  const send = vi.spyOn(S, "transition").mockResolvedValue(FLAG);
  const { onClose } = open(action);
  submit();
  expect(send).not.toHaveBeenCalled();
  expect(screen.getAllByText(/is required/).length).toBeGreaterThan(0);
  fill();
  submit();
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(send).toHaveBeenCalledWith(7, { action, row_version: 3, ...fields });
});

test("a stale flag is reloaded, and the typed text is kept", async () => {
  vi.spyOn(S, "transition").mockRejectedValue(new ApiError(409, { code: "CHANGED", message: "Reload it." }));
  const { reload, onClose } = open("CONFIRM");
  type(/What you found/, "My text");
  submit();
  await screen.findByText(/Someone else changed this flag first/);
  expect(reload).toHaveBeenCalledWith({ queryKey: ["flag", "7"] });
  expect(screen.getByLabelText(/What you found/).value).toBe("My text");
  expect(onClose).not.toHaveBeenCalled();
});
