import { beforeEach, expect, test } from "vitest";
import { as, call } from "./mockCall.js";

beforeEach(() => as("cm-samuel"));

test("the mock answers every ready-made question from the user's own flags, without an AI", async () => {
  const { typed, Questions } = await call("/question/v1/_search");
  expect(typed).toBe(false);
  expect(Questions.map((q) => q.id)).toContain("SUPERVISORS");
  const ids = [...Questions.map((q) => q.id), "WORKERS", "AREAS", "PROBLEMS"];
  for (const id of ids) {
    const { Answer } = await call("/question/v1/_answer", { Question: { readyMade: id } });
    for (const q of Answer.next) if (!ids.includes(q.id)) ids.push(q.id);
    expect(Answer.sentToAi).toBeNull();
    expect(Answer.total).toBeGreaterThanOrEqual(Answer.flags.length + Answer.groups.length);
    for (const f of Answer.flags) expect([f.title, f.innocentReason, f.day].every(Boolean)).toBe(true);
    for (const g of Answer.groups) expect(g.name && g.flagIds.length).toBeTruthy();
  }
  const { Answer } = await call("/question/v1/_answer", { Question: { readyMade: "FIRST" } });
  expect(Answer.total).toBeGreaterThan(0);
  await expect(call("/question/v1/_answer", { Question: { text: "flags" } })).rejects.toMatchObject({ status: 503, code: "AI_OFF" });
  await expect(call("/question/v1/_answer", { Question: { readyMade: "x" } })).rejects.toMatchObject({ status: 400 });
});

test("a field supervisor is offered only their own areas and nobody above or beside them", async () => {
  await as("sup-ravi");
  const { Questions } = await call("/question/v1/_search");
  expect(Questions.some((q) => q.id === "SUPERVISORS")).toBe(false);
  expect(Questions.filter((q) => q.id.startsWith("AREA:")).every((q) => q.id.startsWith("AREA:d1/b2/"))).toBe(true);
  const { Answer } = await call("/question/v1/_answer", { Question: { readyMade: "AREA:d1/b1/" } });
  expect(Answer.total).toBe(0);
});
