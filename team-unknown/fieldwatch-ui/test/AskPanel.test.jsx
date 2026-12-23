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
  sentToAi: "Flags of {WORKER} and {HIDDEN}", hidden: ["Asha"], show: "WORKERS", understood: ["Open flags", "By worker"], text: "1 worker.", total: 1,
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
  expect(await screen.findByText("1 worker.")).toBeTruthy();
  expect(screen.getByText("Ready-made questions").closest("details").open).toBe(false);
  expect(S.answer).toHaveBeenCalledWith({ text: "Flags of W-TEST and Asha" });
  expect(screen.getByText("Flags of {WORKER} and {HIDDEN}").closest("details").open).toBe(false); // there, but not in the way
  expect(screen.queryByText("Made-up problem")).toBeNull(); // nobody asked what for
  expect(screen.getByText(/^Asha:/)).toBeTruthy();
  type("only the high ones");
  await vi.waitFor(() => expect(S.answer).toHaveBeenLastCalledWith({ text: "only the high ones", earlier: ["Flags of W-TEST and Asha"] }));
  fireEvent.click(screen.getByRole("button", { name: "New topic" }));
  expect(screen.queryByText("1 worker.")).toBeNull();
  expect(screen.queryByText("Ready-made questions")).toBeNull();
  expect(screen.getByRole("heading", { name: "What would you like to know?" })).toBeTruthy();
  type("Flags of W-TEST and Asha");
  await screen.findByText("1 worker.");
  expect(S.answer).toHaveBeenLastCalledWith({ text: "Flags of W-TEST and Asha" });
  const flag = { id: 7, title: "Made-up problem", severity: "high", status: "NEW", workerRef: "W-TEST", areaPath: "d1/", day: "2026-01-16", measured: 9, threshold: 4, innocentReason: "Made-up reason" };
  S.answer.mockResolvedValueOnce({ ...ANSWER, show: "FLAGS", text: "2 flags.", total: 2, groups: [], flags: [flag, { ...flag, id: 8 }] });
  type("flags of W-TEST");
  expect((await screen.findByRole("link", { name: /#7/ })).getAttribute("href")).toBe("/flags/7");
  expect(screen.queryByText(/Made-up reason/)).toBeNull();
  S.answer.mockResolvedValueOnce({ ...ANSWER, show: "FLAGS", text: "1 flag.", total: 1, groups: [], flags: [{ ...flag, id: 9 }] });
  type("flag 9");
  expect(await screen.findByText(/Made-up reason/)).toBeTruthy(); // one flag is shown whole
  // On a small screen the panel makes way for the flag, and the talk is still there afterwards.
  window.innerWidth = 400;
  fireEvent.click(screen.getByRole("link", { name: /#9/ }));
  expect(screen.queryByRole("heading", { name: "Ask FieldWatch" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Ask FieldWatch" }));
  expect(screen.getByText("1 worker.")).toBeTruthy();
});

test("starts with a few rows, and shows the others on a click", async () => {
  S.questions.mockResolvedValue(INFO);
  const groups = [1, 2, 3, 4, 5].map((n) => ({ ...ANSWER.groups[0], name: `W-TEST-${n}`, flagIds: [n] }));
  S.answer.mockResolvedValueOnce({ ...ANSWER, total: 12, first: 3, groups });
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Ask FieldWatch" }));
  type("Which workers have flags?");
  expect(await screen.findByText("W-TEST-3")).toBeTruthy();
  expect(screen.queryByText("W-TEST-4")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Show 2 more" }));
  expect(screen.getByText("W-TEST-5")).toBeTruthy();
  expect(screen.getByText("The first 5 of 12.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /^Show \d/ })).toBeNull();
  // Only a number: no rows and no button.
  S.answer.mockResolvedValueOnce({ ...ANSWER, text: "12 workers.", total: 12, first: 0, groups: [], next: [] });
  type("How many workers?");
  expect(await screen.findByText("12 workers.")).toBeTruthy();
  expect(screen.getAllByText(/^The first/)).toHaveLength(1); // only of the answer before
  // One name: the sentence says it, and the others can be opened.
  S.answer.mockResolvedValueOnce({ ...ANSWER, text: "W-TEST-1, with 3 flags.", total: 5, first: 0, groups });
  type("Who has the most?");
  expect(await screen.findByText("W-TEST-1, with 3 flags.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Show the list" }));
  expect(screen.getAllByRole("region", { name: "Result" })).toHaveLength(2);
  // Refused: no word about names, because nothing was looked up.
  S.answer.mockResolvedValueOnce({ ...ANSWER, show: "NOTHING", text: "I only have information about this campaign's flags.", hidden: ["Paris"], understood: [], total: 0, first: 0, groups: [], next: [] });
  type("Is Paris nice?");
  expect(await screen.findByText(/^I only have information/)).toBeTruthy();
  expect(screen.queryByText(/^Paris:/)).toBeNull();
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
