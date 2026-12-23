import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { api, ApiError } from "../../api/client";
import type { Issue } from "../../api/types";
import { groupByRule } from "../../lib/issues";
import { makeIssue } from "../../test/fixtures";
import { IssueGroups } from "./IssueGroups";

const fix = { command: "set_override", location_id: "loc_site_a1", field: "transport_mode", value: "tricycle" };

function many(rule: string, n: number, extra: Partial<Issue> = {}): Issue[] {
  return Array.from({ length: n }, (_, i) =>
    makeIssue({
      id: `${rule}_${i + 1}`,
      rule,
      message: `Site Alpha ${i + 1}: ${rule} message`,
      suggested_fix: fix,
      ...extra,
    }),
  );
}

function renderGroups(issues: Issue[], editable = true) {
  const onChanged = vi.fn().mockResolvedValue(undefined);
  const onDecide = vi.fn().mockResolvedValue(undefined);
  render(
    <IssueGroups
      planId="mp_test"
      groups={groupByRule(issues)}
      sites={[]}
      villages={[]}
      vehicles={["motorbike", "tricycle"]}
      editable={editable}
      busy={false}
      onDecide={onDecide}
      onChanged={onChanged}
    />,
  );
  return { onChanged, onDecide };
}

describe("IssueGroups", () => {
  it("opens a kind of up to 3 issues, and starts a larger one closed", async () => {
    renderGroups([...many("transport_suggestion", 2), ...many("closer_site", 4)]);
    expect(screen.getByText("Site Alpha 1: transport_suggestion message")).toBeInTheDocument();
    expect(screen.getByText("Site Alpha 2: transport_suggestion message")).toBeInTheDocument();
    expect(screen.queryByText("Site Alpha 1: closer_site message")).toBeNull();

    const head = screen.getByRole("button", { name: /Buildings: closer site/ });
    expect(head).toHaveAttribute("aria-expanded", "false");
    expect(head).toHaveTextContent("Show");
    await userEvent.click(head);
    expect(head).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Site Alpha 4: closer_site message")).toBeInTheDocument();
  });

  it("offers Accept all only for more than one issue that all have a fix", () => {
    renderGroups([
      ...many("transport_suggestion", 2),
      ...many("closer_site", 1),
      ...many("move_site", 2, { suggested_fix: null }),
    ]);
    expect(screen.getByRole("button", { name: "Accept all 2" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^Accept all/ })).toHaveLength(1);
    // Rejecting all needs no fix, but still more than one issue.
    expect(screen.getAllByRole("button", { name: "Reject all" })).toHaveLength(2);
  });

  it("accepts all at once and says what happened", async () => {
    const decideAll = vi.spyOn(api, "decideAll").mockResolvedValue({ decided: 2 });
    const { onChanged } = renderGroups(many("transport_suggestion", 2));
    await userEvent.click(screen.getByRole("button", { name: "Accept all 2" }));
    expect(decideAll).toHaveBeenCalledWith("mp_test", "transport_suggestion", "accepted", undefined);
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(onChanged).toHaveBeenCalledWith(expect.stringMatching(/^Accepted 2 suggestions/));
  });

  it("asks first when accepting all changes the totals", async () => {
    const decideAll = vi.spyOn(api, "decideAll").mockResolvedValue({ decided: 2 });
    const { onChanged } = renderGroups(many("missing_from_file", 2));
    await userEvent.click(screen.getByRole("button", { name: "Accept all 2" }));
    expect(screen.getByText(/This changes the totals/)).toBeInTheDocument();
    expect(decideAll).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByText(/This changes the totals/)).toBeNull();
    expect(decideAll).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Accept all 2" }));
    await userEvent.click(screen.getByRole("button", { name: "Accept all 2" }));
    expect(decideAll).toHaveBeenCalledWith("mp_test", "missing_from_file", "accepted", undefined);
    expect(onChanged).toHaveBeenCalledWith(expect.stringContaining("Accepted"));
  });

  it("rejects all with a reason", async () => {
    const decideAll = vi.spyOn(api, "decideAll").mockResolvedValue({ decided: 3 });
    const { onChanged } = renderGroups(many("transport_suggestion", 3));
    await userEvent.click(screen.getByRole("button", { name: "Reject all" }));
    await userEvent.type(screen.getByLabelText("Why? (optional)"), "  Roads are fine this year ");
    await userEvent.click(screen.getByRole("button", { name: "Reject all 3" }));
    expect(decideAll).toHaveBeenCalledWith("mp_test", "transport_suggestion", "rejected", "Roads are fine this year");
    expect(onChanged).toHaveBeenCalledWith(expect.stringContaining("Rejected"));
  });

  it("shows an API error and does not report a change", async () => {
    vi.spyOn(api, "decideAll").mockRejectedValue(new ApiError(409, "the plan is final"));
    const { onChanged } = renderGroups(many("transport_suggestion", 2));
    await userEvent.click(screen.getByRole("button", { name: "Accept all 2" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("the plan is final");
    expect(onChanged).not.toHaveBeenCalled();
  });

  it("offers nothing to decide at once when the plan can't be changed", () => {
    renderGroups(many("transport_suggestion", 3), false);
    expect(screen.queryByRole("button", { name: /Accept all/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Reject all/ })).toBeNull();
    // The cards still show, but their own buttons are off.
    const accepts = screen.getAllByRole("button", { name: "Accept" });
    expect(accepts).toHaveLength(3);
    for (const b of accepts) expect(b).toBeDisabled();
  });
});
