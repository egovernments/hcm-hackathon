import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../../api/client";
import { CHECK_NAMES } from "../../lib/checks";
import { makeCheck, makeIssue, makePlan } from "../../test/fixtures";
import { FinalCheck } from "./FinalCheck";

const failed = makeCheck({ check_name: "no_blocking_issues", passed: false, failures: ["Tikem Sud is missing"] });

describe("FinalCheck", () => {
  beforeEach(() => {
    vi.spyOn(api, "issues").mockResolvedValue([]);
  });
  afterEach(() => {
    window.location.hash = "";
  });

  it("offers to compare scenarios here, the last chance before the plan becomes final", async () => {
    vi.spyOn(api, "checks").mockResolvedValue([]);
    render(<FinalCheck plan={makePlan({ status: "issue_review" })} onChange={vi.fn()} />);
    await userEvent.click(await screen.findByRole("button", { name: "Compare scenarios before finalising" }));
    expect(window.location.hash).toBe("#/p/mp_test/try?from=check");
  });

  it("does not offer it once the plan is final", async () => {
    vi.spyOn(api, "checks").mockResolvedValue([]);
    render(<FinalCheck plan={makePlan({ status: "final" })} onChange={vi.fn()} />);
    expect(await screen.findAllByText("Not checked yet")).not.toHaveLength(0);
    expect(screen.queryByRole("button", { name: "Compare scenarios before finalising" })).not.toBeInTheDocument();
  });

  it("lists every check before the first run", async () => {
    vi.spyOn(api, "checks").mockResolvedValue([]);
    render(<FinalCheck plan={makePlan()} onChange={vi.fn()} />);
    expect(await screen.findAllByText("Not checked yet")).toHaveLength(CHECK_NAMES.length);
  });

  it("says what did not pass and leads to the step that puts it right", async () => {
    vi.spyOn(api, "checks").mockResolvedValue([]);
    vi.spyOn(api, "finalise").mockResolvedValue({ status: "issue_review", checks: [makeCheck(), failed], outputs: [] });
    render(<FinalCheck plan={makePlan()} onChange={vi.fn().mockResolvedValue(undefined)} />);
    await userEvent.click(await screen.findByRole("button", { name: "Run the final check" }));
    expect(await screen.findByRole("heading", { name: "1 check did not pass" })).toBeInTheDocument();
    expect(screen.getByText("Tikem Sud is missing")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Put it right in “Decisions”" }));
    expect(window.location.hash).toBe("#/p/mp_test/decisions");
  });

  it("says that open suggestions do not stop the plan", async () => {
    vi.spyOn(api, "checks").mockResolvedValue([]);
    vi.spyOn(api, "issues").mockResolvedValue([makeIssue()]);
    render(<FinalCheck plan={makePlan()} onChange={vi.fn()} />);
    expect(await screen.findByText(/1 suggestion still to check on the ground/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "See the suggestions" }));
    expect(window.location.hash).toBe("#/p/mp_test/suggestions");
  });

  it("marks the result of an earlier run as old", async () => {
    vi.spyOn(api, "checks").mockResolvedValue([makeCheck()]);
    render(<FinalCheck plan={makePlan()} onChange={vi.fn()} />);
    expect(await screen.findByText(/result of the last run/)).toBeInTheDocument();
  });

  it("goes on to the final plan when all passed", async () => {
    vi.spyOn(api, "checks").mockResolvedValue([makeCheck()]);
    render(<FinalCheck plan={makePlan({ status: "final" })} onChange={vi.fn()} />);
    await userEvent.click(await screen.findByRole("button", { name: "See the final plan" }));
    expect(window.location.hash).toBe("#/p/mp_test/final");
    expect(screen.queryByRole("button", { name: /final check/ })).toBeNull();
  });
});
