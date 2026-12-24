import { expect, test } from "vitest";
import en from "../../configs/reportAssistant/en.json";
import { matchPeople, shareLines, shareWith } from "./people";

const t = (key) => en[key];
const employees = [
  { code: "EMP-1", user: { userServiceUuid: "id-1" } },
  { code: "EMP-2", user: { uuid: "id-2" } },
  { code: "EMP-3", user: {} },
];
const find = async (_, codes) => matchPeople(codes, employees);
const client = (statuses) => ({
  share: async (tenant, run, ids) => ({ share: { recipients: ids.map((userId) => ({ userId, status: statuses[userId] })) } }),
});

test("codes are matched in any case and once; one without a user is not known", () => {
  expect(matchPeople(["emp-1", "EMP-1", "EMP-3", "EMP-9"], employees)).toEqual({
    found: [{ code: "emp-1", id: "id-1" }],
    unknown: ["EMP-3", "EMP-9"],
  });
});

test("nobody found: nothing is sent", async () => {
  const never = {
    share: () => {
      throw new Error("must not be called");
    },
  };
  const result = await shareWith(never, "demo", "run", ["EMP-9"], find);
  expect(result).toEqual({ sent: [], failed: [], unknown: ["EMP-9"] });
  expect(shareLines(result, t)).toEqual(["We could not find any of these codes. Check them and try again."]);
});

test("everyone got it", async () => {
  const result = await shareWith(client({ "id-1": "SENT", "id-2": "SENT" }), "demo", "run", ["EMP-1", "EMP-2"], find);
  expect(result).toEqual({ sent: ["EMP-1", "EMP-2"], failed: [], unknown: [] });
  expect(shareLines(result, t)).toEqual(["Report shared."]);
});

test("one got it, one did not, one is not known", async () => {
  const result = await shareWith(client({ "id-1": "SENT", "id-2": "FAILED" }), "demo", "run", ["EMP-1", "EMP-2", "EMP-9"], find);
  expect(shareLines(result, t)).toEqual(["Shared with 1 of 2 people. Not delivered to: EMP-2", "We could not find these codes: EMP-9"]);
});

test("nobody got it", async () => {
  const result = await shareWith(client({ "id-2": "FAILED" }), "demo", "run", ["EMP-2"], find);
  expect(shareLines(result, t)).toEqual(["The report was not delivered to: EMP-2"]);
});
