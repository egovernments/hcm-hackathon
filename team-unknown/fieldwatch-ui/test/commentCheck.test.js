import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("../src/services/ai.js", () => ({ askAi: vi.fn() }));
const { askAi } = await import("../src/services/ai.js");
const { checkComments, normalise, remember, usedOn } = await import("../src/services/commentCheck.js");

beforeEach(() => sessionStorage.clear());
afterEach(() => vi.clearAllMocks());

const FLAG = { id: 7, title: "Deliveries at unusual hours", ruleId: "R-HOURS-01", severity: "medium", status: "NEW", measured: 6, threshold: 4 };

test("normalise ignores case, accents, punctuation and spacing", () => {
  expect(normalise("  Checked,  all FINE!! ")).toBe("checked all fine");
  expect(normalise("Vérifié")).toBe(normalise("verifie"));
});

test("a comment saved on one flag is spotted on another, and only a hash is kept", () => {
  remember("u1", 4, ["Checked with the team lead; the market day started early."]);
  expect(usedOn("u1", 7, "checked with the team lead - the market day started early")).toBe(4);
  expect(usedOn("u1", 4, "Checked with the team lead; the market day started early.")).toBeNull(); // same flag
  expect(usedOn("u2", 7, "Checked with the team lead; the market day started early.")).toBeNull(); // other user
  expect(sessionStorage.getItem("fw-comment-hashes:u1")).not.toMatch(/team lead/);
});

test("a reused comment is flagged without asking Claude", async () => {
  remember("u1", 4, ["Approved by the team lead"]);
  const r = await checkComments({ user: "u1", flag: FLAG, action: "DISMISS", comments: [{ field: "comments", text: "Approved by the team lead." }], values: {}, ai: true });
  expect(r.warnings.comments).toEqual({ verdict: "reused", reason: expect.stringMatching(/flag #4/) });
  expect(askAi).not.toHaveBeenCalled();
});

test("Claude's verdicts become warnings; a comment that fits gets none", async () => {
  askAi.mockResolvedValue({ comments: [{ field: "finding", verdict: "fits", reason: "" }, { field: "note", verdict: "too_vague", reason: "Say what you checked." }] });
  const r = await checkComments({
    user: "u1", flag: FLAG, action: "CONFIRM", values: { contact_made: "CALL" }, ai: true,
    comments: [{ field: "finding", text: "Six visits logged between 04:10 and 04:50." }, { field: "comments", text: "ok" }],
  });
  // The dialog's workflow.comments is "note" to the AI helper, and back.
  expect(r).toEqual({ warnings: { comments: { verdict: "too_vague", reason: "Say what you checked." } }, aiError: null, aiChecked: true });
  const [feature, body] = askAi.mock.calls[0];
  expect(feature).toBe("comment");
  expect(body.comments.map((c) => c.field)).toEqual(["finding", "note"]);
  expect(body.choices.contact_made).toBe("Phone call");
  expect(body.flag).toMatchObject({ rule_id: "R-HOURS-01", measured: 6, threshold: 4 });
  expect(JSON.stringify(body.flag)).not.toMatch(/worker|area/);
});

test("when Claude cannot be reached, the step is not blocked", async () => {
  askAi.mockRejectedValue(new Error("Claude is not answering right now."));
  const r = await checkComments({ user: "u1", flag: FLAG, action: "CLOSE", comments: [{ field: "outcome", text: "Retrained on sync." }], values: {}, ai: true });
  expect(r).toEqual({ warnings: {}, aiError: "Claude is not answering right now.", aiChecked: false });
});

test("without the AI helper only the repeat check runs", async () => {
  const r = await checkComments({ user: "u1", flag: FLAG, action: "CLOSE", comments: [{ field: "outcome", text: "done" }], values: {}, ai: false });
  expect(r.warnings).toEqual({});
  expect(askAi).not.toHaveBeenCalled();
});
