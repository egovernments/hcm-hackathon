import { beforeEach, expect, test } from "vitest";
import { as, call } from "./mockCall.js";

beforeEach(() => as("cm-samuel"));

test("the mock answers every ready-made question from the user's own flags, without an AI", async () => {
  const { typed, Questions } = await call("/question/v1/_search");
  expect(typed).toBe(false);
  for (const q of Questions) {
    const { Answer } = await call("/question/v1/_answer", { Question: { readyMade: q.id } });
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
