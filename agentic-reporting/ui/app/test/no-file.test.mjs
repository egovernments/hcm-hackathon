import { test } from "node:test"; import assert from "node:assert/strict"; import { noFile } from "../server/no-file.mjs";

test("a report with no part open to a role is a refusal with its reason, not a fault to try again", () => {
  const closed = noFile(422, "No part of this report is open to your role.");
  assert.deepEqual(closed, { status: 422, title: "There is no file for this report", text: "No part of this report is open to your role." });
  for (const s of [0, 500, 503]) assert.equal(noFile(s).status, 502); assert.match(noFile(500).text, /try again/);
});
