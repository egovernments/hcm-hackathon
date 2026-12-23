import { expect, test } from "vitest";
import { finishJobs, updateJob } from "./jobs";

const jobs = [
  { id: "a", state: "running", whenKey: "STARTED" },
  { id: "b", state: "scheduled", when: "2026-12-28 08:00" },
];

test("a running report completes and shows when", () => {
  expect(finishJobs(jobs, ["a"], "2026-12-23 18:00")[0]).toEqual({ id: "a", state: "done", when: "2026-12-23 18:00", whenKey: undefined });
});

test("reports that are not running are left alone", () => {
  expect(finishJobs(jobs, ["a", "b"], "now")[1]).toBe(jobs[1]);
});

test("only the chosen report changes", () => {
  const updated = updateJob(jobs, "b", { state: "paused" });
  expect(updated[1].state).toBe("paused");
  expect(updated[0]).toBe(jobs[0]);
});
