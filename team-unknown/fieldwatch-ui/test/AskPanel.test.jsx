import { afterEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useAsk } from "../src/components/AskPanel.jsx";
import { FieldWatchService as S } from "../src/services/fieldwatch/FieldWatchService.js";
import { ApiError } from "../src/services/errors.js";

vi.mock("../src/services/fieldwatch/FieldWatchService.js", () => ({ FieldWatchService: { questions: vi.fn(), answer: vi.fn() } }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const INFO = { typed: true, Questions: [{ id: "WORKERS", text: "Which workers have the most open flags?" }] };
const ANSWER = {
  sentToAi: "Flags of {WORKER} and {HIDDEN}", hidden: ["Asha"], show: "WORKERS", understood: ["Open flags", "By worker"], text: "1 worker, with 3 matching flags.", total: 1,
  flags: [], groups: [{ name: "W-TEST", flags: 3, open: 3, high: 1, overdue: 2, problems: ["Made-up problem"], flagIds: [7, 8] }],
  next: [{ id: "WORKER:W-TEST", text: "What happened with W-TEST?" }],
};
const Shell = () => { const a = useAsk(); return <>{a.button}{a.panel}</>; };
const show = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter><Shell /></MemoryRouter>
  </QueryClientProvider>,
);
const type = (text) => {
  fireEvent.change(screen.getByLabelText("Your question"), { target: { value: text } });
  fireEvent.click(screen.getAllByRole("button", { name: "Ask" }).at(-1));
};

test("shows the answer, what the AI read and which words were left out", async () => {
  S.questions.mockResolvedValue(INFO);
  S.answer.mockResolvedValue(ANSWER);
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Ask FieldWatch" }));
  // The questions start in the panel; once a talk has begun they are folded above the field.
  expect(screen.getByRole("button", { name: INFO.Questions[0].text })).toBeTruthy();
  expect(screen.queryByText("Ready-made questions")).toBeNull();
  type("Flags of W-TEST and Asha");
  expect(await screen.findByText("1 worker, with 3 matching flags.")).toBeTruthy();
  expect(screen.getByText("Ready-made questions").closest("details").open).toBe(false);
  expect(S.answer).toHaveBeenCalledWith({ text: "Flags of W-TEST and Asha" });
  expect(screen.getByText("Flags of {WORKER} and {HIDDEN}")).toBeTruthy();
  expect(screen.getByText(/^Asha:/)).toBeTruthy();
  type("only the high ones");
  await vi.waitFor(() => expect(S.answer).toHaveBeenLastCalledWith({ text: "only the high ones", earlier: ["Flags of W-TEST and Asha"] }));
  fireEvent.click(screen.getByRole("button", { name: "New topic" }));
  expect(screen.queryByText("1 worker, with 3 matching flags.")).toBeNull();
  expect(screen.queryByText("Ready-made questions")).toBeNull();
  expect(screen.getByRole("heading", { name: "What would you like to know?" })).toBeTruthy();
  type("Flags of W-TEST and Asha");
  await screen.findByText("1 worker, with 3 matching flags.");
  expect(S.answer).toHaveBeenLastCalledWith({ text: "Flags of W-TEST and Asha" });
  expect(screen.getByRole("link", { name: "Flag 7" }).getAttribute("href")).toBe("/flags/7");
  // On a small screen the panel makes way for the flag, and the talk is still there afterwards.
  window.innerWidth = 400;
  fireEvent.click(screen.getByRole("link", { name: "Flag 7" }));
  expect(screen.queryByRole("heading", { name: "Ask FieldWatch" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Ask FieldWatch" }));
  expect(screen.getByText("1 worker, with 3 matching flags.")).toBeTruthy();
});

test("without a model only the ready-made questions are offered", async () => {
  S.questions.mockResolvedValue({ ...INFO, typed: false });
  S.answer.mockResolvedValue({ ...ANSWER, sentToAi: null, hidden: [] });
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Ask FieldWatch" }));
  expect(screen.queryByLabelText("Your question")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: INFO.Questions[0].text }));
  expect(await screen.findByText("No AI was used for this answer.")).toBeTruthy();
  expect(S.answer).toHaveBeenCalledWith({ readyMade: "WORKERS" });
  // The next question comes from the answer.
  fireEvent.click(screen.getByRole("button", { name: "What happened with W-TEST?" }));
  await vi.waitFor(() => expect(S.answer).toHaveBeenLastCalledWith({ readyMade: "WORKER:W-TEST" }));
});

test("an error is said, and an engine without the call shows no button", async () => {
  S.questions.mockResolvedValue(INFO);
  S.answer.mockRejectedValue(new ApiError(503, { code: "AI_AWAY", message: "The AI did not answer." }));
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Ask FieldWatch" }));
  type("flags");
  expect(await screen.findByText("The AI did not answer.")).toBeTruthy();
  cleanup();
  S.questions.mockRejectedValue(new ApiError(404, { message: "No such call" }));
  show();
  await vi.waitFor(() => expect(S.questions).toHaveBeenCalledTimes(3)); // at first, when the panel opened, and now
  expect(screen.queryByRole("button", { name: "Ask FieldWatch" })).toBeNull();
});
