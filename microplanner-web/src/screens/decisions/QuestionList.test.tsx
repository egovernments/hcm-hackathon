import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { api, ApiError } from "../../api/client";
import type { Issue } from "../../api/types";
import { makeIssue } from "../../test/fixtures";
import { importance, IMPORTANCE_WORDS } from "../../lib/questions";
import { QuestionList } from "./QuestionList";

const fix = { command: "set_override", location_id: "loc_site_a1", field: "transport_mode", value: "tricycle" };

function many(rule: string, n: number, extra: Partial<Issue> = {}): Issue[] {
  return Array.from({ length: n }, (_, i) =>
    makeIssue({ id: `${rule}_${i + 1}`, rule, message: `Message ${i + 1}`, suggested_fix: fix, ...extra }),
  );
}

function renderList(issues: Issue[]) {
  const onChanged = vi.fn().mockResolvedValue(undefined);
  const onPick = vi.fn();
  render(
    <QuestionList
      planId="mp_test"
      sections={(["must", "important", "optional"] as const).map((level) => ({
        title: IMPORTANCE_WORDS[level],
        tone: "blue",
        issues: issues.filter((i) => importance(i) === level),
      }))}
      places={[]}
      currentId={issues[0]?.id ?? null}
      busy={false}
      onPick={onPick}
      onChanged={onChanged}
    />,
  );
  return { onChanged, onPick };
}

describe("QuestionList", () => {
  it("groups by how important a question is, and jumps to one", async () => {
    const must = makeIssue({ id: "must", rule: "some_rule", severity: "blocking" });
    const { onPick } = renderList([must, ...many("transport_suggestion", 2)]);
    const section = screen.getByRole("region", { name: "Must decide" });
    await userEvent.click(within(section).getByRole("button", { name: "some rule" }));
    expect(onPick).toHaveBeenCalledWith(must);
    expect(screen.getByRole("region", { name: "Changes the plan" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Good to check" })).toBeNull();
  });

  it("says yes to a whole kind", async () => {
    vi.spyOn(api, "decideAll").mockResolvedValue({ decided: 3 });
    const { onChanged } = renderList(many("transport_suggestion", 3));
    await userEvent.click(screen.getByRole("button", { name: "Yes to all 3" }));
    expect(api.decideAll).toHaveBeenCalledWith("mp_test", "transport_suggestion", "accepted", undefined);
    expect(onChanged).toHaveBeenCalledWith("Transport: yes to 3 questions");
  });

  it("asks again before a kind that changes the totals", async () => {
    const decideAll = vi.spyOn(api, "decideAll").mockResolvedValue({ decided: 2 });
    decideAll.mockClear();
    renderList(many("missing_from_file", 2, { severity: "blocking" }));
    await userEvent.click(screen.getByRole("button", { name: "Yes to all 2" }));
    expect(decideAll).not.toHaveBeenCalled();
    expect(screen.getByText("This changes the totals of the plan.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Yes to all 2" }));
    expect(decideAll).toHaveBeenCalledTimes(1);
  });

  it("says no to a whole kind with a reason, and shows an error of the server", async () => {
    vi.spyOn(api, "decideAll").mockRejectedValue(new ApiError(409, "The plan has changed"));
    const { onChanged } = renderList(many("closer_site", 2));
    await userEvent.click(screen.getByRole("button", { name: "No to all" }));
    await userEvent.type(screen.getByRole("textbox"), "Rivers");
    await userEvent.click(screen.getByRole("button", { name: "No to all 2" }));
    expect(api.decideAll).toHaveBeenCalledWith("mp_test", "closer_site", "rejected", "Rivers");
    expect(await screen.findByRole("alert")).toHaveTextContent("The plan has changed");
    expect(onChanged).not.toHaveBeenCalled();
  });

  it("offers no answer for all while a search hides some of them", async () => {
    renderList(many("transport_suggestion", 9));
    expect(screen.getByRole("button", { name: "Yes to all 9" })).toBeInTheDocument();
    await userEvent.type(screen.getByRole("searchbox"), "Message 3");
    expect(screen.queryByRole("button", { name: /Yes to all/ })).toBeNull();
  });
});
