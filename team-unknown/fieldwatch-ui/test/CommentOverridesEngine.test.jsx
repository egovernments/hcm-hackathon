import { afterEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

// Against the engine: it rejects fields it does not know, so no workflow.commentCheck.
vi.mock("../src/services/http.js", async (original) => ({ ...(await original()), RECORDS_COMMENT_CHECK: false }));
vi.mock("../src/services/ai.js", () => ({
  aiAnswers: (status) => status?.enabled === true,
  aiStatusQuery: { queryKey: ["ai-status"], queryFn: async () => ({ enabled: true }), staleTime: Infinity, retry: false },
  askAi: vi.fn(async () => ({ comments: [{ field: "note", verdict: "too_vague", reason: "Say what you checked." }] })),
}));
const { TransitionDialog } = await import("../src/components/TransitionDialog.jsx");
const { FieldWatchService: S } = await import("../src/services/fieldwatch/FieldWatchService.js");

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test("Dismiss anyway sends no comment check to the engine", async () => {
  sessionStorage.clear();
  vi.spyOn(S, "me").mockResolvedValue({ userId: "u1" });
  const send = vi.spyOn(S, "transition").mockResolvedValue({});
  const flag = { id: 9, tenantId: "st", rowVersion: 2, context: {}, title: "t", ruleId: "R-RATE-01", allowedActions: ["DISMISS"] };
  const onClose = vi.fn();
  render(<QueryClientProvider client={new QueryClient()}><TransitionDialog flag={flag} action="DISMISS" onClose={onClose} /></QueryClientProvider>);
  fireEvent.click(screen.getByLabelText("Other"));
  fireEvent.change(screen.getByLabelText(/Note/), { target: { value: "ok" } });
  fireEvent.submit(document.getElementById("fw-transition"));
  await screen.findByText("Too vague.");
  fireEvent.submit(document.getElementById("fw-transition"));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(send).toHaveBeenCalledWith(flag, { action: "DISMISS", reasonCode: "OTHER", comments: "ok" }, undefined);
});
