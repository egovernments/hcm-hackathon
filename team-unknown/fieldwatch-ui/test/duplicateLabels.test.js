import { expect, test } from "vitest";
import { EVIDENCE_LABELS } from "../src/utils/constants.js";
import { formatEvidence, safeEvidence } from "../src/utils/format.js";

// What the engine's ChildResults signal can put in a flag of R-DUP-01 or R-STRENGTH-01.
const KEYS = [
  "same_dose_again", "two_strengths_same_cycle", "given_after_referral", "other_dose_same_cycle", "other_medicine_same_cycle",
  "given_after_not_given", "redose_not_allowed", "not_given_after_given", "same_result_twice", "different_result",
  "repeats_of_own_record", "repeats_of_another_worker", "other_workers_involved", "other_worker_codes",
  "possible_double_registrations", "beneficiaries_affected",
];

test("every detail of a duplicate flag has a label and is shown", () => {
  expect(KEYS.filter((k) => !Object.hasOwn(EVIDENCE_LABELS, k))).toEqual([]);
  expect(safeEvidence(Object.fromEntries(KEYS.map((k) => [k, 1]))).hidden).toBe(0);
});

test("the other workers' codes are listed", () => {
  const evidence = { other_worker_codes: ["W-0A1B2C3D4E", "W-5F6A7B8C9D"] };
  expect(safeEvidence(evidence).shown).toHaveLength(1);
  expect(formatEvidence("other_worker_codes", evidence.other_worker_codes, "UTC")).toMatchObject({
    label: "Codes of those workers", text: "W-0A1B2C3D4E, W-5F6A7B8C9D",
  });
});
