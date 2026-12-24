import { StrictMode } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { FlagSummary, NextStep } from "../src/components/FlagCard.jsx";
import { Trail } from "../src/components/FlagParts.jsx";
import { FieldWatchService as S } from "../src/services/fieldwatch/FieldWatchService.js";
import { ApiError } from "../src/services/errors.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const FLAG = {
  id: 7, tenantId: "st", rowVersion: 1, status: "NEW", severity: "high", level: 1, title: "t", explanation: "e", innocentReason: "r", measured: 21, threshold: 20,
  ruleId: "R-RATE-01", ruleVersion: 1, areaPath: "d1/", eventAt: Date.parse("2030-01-01T08:00:00Z"), detectedAt: Date.parse("2030-01-01T08:05:00Z"),
  allowedActions: [], trail: [],
};
const show = (flag) =>
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><FlagSummary flag={{ ...FLAG, ...flag }} /><NextStep flag={{ ...FLAG, ...flag }} /></MemoryRouter></QueryClientProvider>);

test("an open flag with no allowed actions says why, and has no buttons", () => {
  show({});
  expect(screen.getByText(/You can read this flag, but not change it/)).toBeTruthy();
  expect(screen.queryAllByRole("button")).toEqual([]);
});

test("buttons come from allowedActions only", () => {
  show({ allowedActions: ["START_REVIEW", "DISMISS"] });
  expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Start review", "Dismiss"]);
  expect(screen.queryByText("Read only")).toBeNull();
});

test("the card says when to dismiss, only beside another step", () => {
  show({ status: "IN_REVIEW", allowedActions: ["CONFIRM", "DISMISS"] });
  expect(screen.getByText(/Dismiss it if there is an innocent reason/)).toBeTruthy();
  cleanup();
  show({ status: "ACTION", allowedActions: ["CLOSE"] });
  expect(screen.queryByText(/Dismiss it/)).toBeNull();
});

test("the sentence marks the measured value and the limit, and stays whole when they are not in it", () => {
  const marked = (flag) => {
    show(flag);
    const p = document.querySelector(".explain");
    const out = [p.textContent, [...p.querySelectorAll("b")].map((b) => b.textContent)];
    cleanup();
    return out;
  };
  const says = (text, measured, threshold) => marked({ explanation: text, measured, threshold });
  expect(says("They gave 13.6% more. The limit is 5%.", 13.6, 5)).toEqual(["They gave 13.6% more. The limit is 5%.", ["13.6%", "5%"]]);
  expect(says("120 in 20 minutes, 20. The limit is 2.", 20, 2)).toEqual(["120 in 20 minutes, 20. The limit is 2.", ["20", "2"]]);
  expect(says("2 repeats in one day.", 2, 1)[1]).toEqual(["2"]);
  expect(says("Nothing here.", 7, 1)).toEqual(["Nothing here.", []]);
});

test("a finished flag is finished, not read only", () => {
  show({ status: "CLOSED" });
  expect(screen.queryByText("No further steps.")).toBeNull();
  expect(document.querySelector(".fw-next.done")).toBeTruthy();
  expect(screen.queryByText("Read only")).toBeNull();
});

test("AI text is labelled AI Generated and comes beside the rule's own sentence", () => {
  show({ explanation: "The rule's sentence.", aiExplanation: { text: "Likely a late shipment.", nextStep: "Check the shipment." } });
  expect(screen.getByText("The rule's sentence.")).toBeTruthy();
  const note = screen.getByRole("note", { name: "AI Generated" });
  expect(note.textContent).toContain("AI Generated");
  expect(note.textContent).toContain("Likely a late shipment.");
  expect(note.textContent).toContain("Next step: Check the shipment.");
});

test("without AI text there is no AI box", () => {
  show({});
  expect(screen.queryByRole("note", { name: "AI Generated" })).toBeNull();
});

const qc = new QueryClient();
const page = (flag) => <QueryClientProvider client={qc}><MemoryRouter><NextStep flag={{ ...FLAG, ...flag }} /></MemoryRouter></QueryClientProvider>;

test("the card names the step and shows what earlier steps recorded, without a form", () => {
  render(page({ status: "VALIDATED", allowedActions: ["RECORD_ACTION", "DISMISS"], context: { finding: "Entered together" } }));
  expect(screen.getByRole("heading", { name: "What will you do about it?" })).toBeTruthy();
  expect(screen.getByText("Recorded so far").parentElement.textContent).toContain("Entered together");
  expect(document.querySelector("form")).toBeNull();
});

test("Start review saves on the first click, once, without a dialog", async () => {
  let saved;
  const send = vi.spyOn(S, "transition").mockReturnValue(new Promise((resolve) => { saved = resolve; }));
  render(page({ allowedActions: ["START_REVIEW", "DISMISS"] }));
  const button = screen.getByRole("button", { name: "Start review" });
  fireEvent.click(button);
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(button.disabled).toBe(true)); // while it saves, a second click does nothing
  expect(send.mock.calls[0][0]).toMatchObject({ id: 7, rowVersion: 1 });
  expect(send.mock.calls[0][1]).toEqual({ action: "START_REVIEW" });
  expect(screen.queryByRole("dialog")).toBeNull();
  saved({ ...FLAG, status: "IN_REVIEW", rowVersion: 2 });
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading")));
});

test("a review that could not start says why, and can be tried again", async () => {
  vi.spyOn(S, "transition").mockRejectedValue(new ApiError(403, { code: "NOT_ESCALATED", message: "Not your level." }));
  render(page({ allowedActions: ["START_REVIEW", "DISMISS"] }));
  fireEvent.click(screen.getByRole("button", { name: "Start review" }));
  expect((await screen.findByRole("alert")).textContent).toBe("Not your level.");
  expect(screen.getByRole("button", { name: "Start review" }).disabled).toBe(false);
});

const opened = (flag, autoStart = true) => (
  <StrictMode><QueryClientProvider client={qc}><MemoryRouter><NextStep flag={{ ...FLAG, ...flag }} autoStart={autoStart} /></MemoryRouter></QueryClientProvider></StrictMode>
);
const settle = () => act(() => new Promise((resolve) => { setTimeout(resolve, 20); }));
const MAY_START = { allowedActions: ["START_REVIEW", "DISMISS"] };

test("opening a new flag starts its review once, from the fresh copy", async () => {
  const send = vi.spyOn(S, "transition").mockResolvedValue({ ...FLAG, status: "IN_REVIEW", rowVersion: 3 });
  const { rerender } = render(opened(MAY_START, false)); // still loading: the copy may be old
  await settle();
  expect(send).not.toHaveBeenCalled();
  rerender(opened({ ...MAY_START, rowVersion: 2 }));
  await settle();
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0][0]).toMatchObject({ id: 7, rowVersion: 2 });
  expect(send.mock.calls[0][1]).toEqual({ action: "START_REVIEW" });
  rerender(opened(MAY_START, false)); // a later reload does not start it again
  rerender(opened(MAY_START));
  await settle();
  expect(send).toHaveBeenCalledTimes(1);
});

test("opening starts nothing when the user may not, or the review has begun", async () => {
  const send = vi.spyOn(S, "transition");
  const { rerender } = render(opened({}));
  await settle();
  rerender(opened(MAY_START, false)); // it escalates to the user while the page is open
  rerender(opened(MAY_START));
  await settle();
  cleanup();
  render(opened({ status: "IN_REVIEW", allowedActions: ["CONFIRM", "DISMISS"] }));
  await settle();
  expect(send).not.toHaveBeenCalled();
});

test("a review that could not start by itself says why and leaves the button", async () => {
  const send = vi.spyOn(S, "transition").mockRejectedValue(new ApiError(403, { code: "NOT_ESCALATED", message: "Not your level." }));
  render(opened(MAY_START));
  expect((await screen.findByRole("alert")).textContent).toBe("Not your level.");
  expect(screen.getByRole("button", { name: "Start review" }).disabled).toBe(false);
  await settle();
  expect(send).toHaveBeenCalledTimes(1);
});

test("Dismiss opens a dialog, and Cancel leaves the flag as it is", () => {
  const send = vi.spyOn(S, "transition");
  render(page({ allowedActions: ["START_REVIEW", "DISMISS"] }));
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  expect(within(screen.getByRole("dialog")).getAllByRole("textbox")).toHaveLength(1); // the note
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(send).not.toHaveBeenCalled();
});

test("a live change under an open dialog keeps the typed text and stops the step", () => {
  const { rerender } = render(page({ status: "IN_REVIEW", allowedActions: ["CONFIRM", "DISMISS"] }));
  fireEvent.click(screen.getByRole("button", { name: "Validate" }));
  fireEvent.change(screen.getByLabelText(/What you found/), { target: { value: "My text" } });
  rerender(page({ status: "VALIDATED", rowVersion: 2, allowedActions: ["RECORD_ACTION", "DISMISS"] }));
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByLabelText(/What you found/).value).toBe("My text");
  expect(dialog.getByText(/no longer possible/)).toBeTruthy();
  expect(dialog.getByRole("button", { name: "Validate" }).disabled).toBe(true);
});

test("history is newest first, names each step once, and folds the older part", () => {
  const trail = [
    { at: 1, action: "RAISED", actor: "engine", toStatus: "NEW" },
    { at: 2, action: "ESCALATED", actor: "engine", fromStatus: "NEW", toStatus: "NEW" },
    { at: 3, action: "START_REVIEW", actor: "u", fromStatus: "NEW", toStatus: "IN_REVIEW" },
  ];
  render(<Trail trail={trail} limit={2} />);
  const items = () => screen.getAllByRole("listitem").map((li) => li.textContent);
  expect(items()).toHaveLength(2);
  expect(items()[0]).toMatch(/^Review started .*by u$/);
  expect(items()[1]).toContain("Reported");
  expect(items()[1]).not.toContain("Raised → Raised");
  fireEvent.click(screen.getByRole("button", { name: "Show 1 earlier" }));
  expect(items()[2]).toContain("Raised");
  fireEvent.click(screen.getByRole("button", { name: "Show less" }));
  expect(items()).toHaveLength(2);
});
