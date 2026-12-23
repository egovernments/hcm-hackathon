// What "Decisions" and "Suggestions" share: the plan, answering, taking back, and what the last click changed.

import { useState } from "react";
import { api } from "../../api/client";
import type { Answer, Issue, Microplan, Outline, Total } from "../../api/types";
import { useAction, useLoad } from "../../components/ui";
import type { Decision } from "../../lib/issues";
import { usePlanData } from "../plan/planData";

/** What the last click did, until the next one. */
export interface Saved {
  what: string;
  before: Total[];
  /** The question to open again with Undo. */
  issueId: string | null;
}

const NONE: Outline[] = [];

const SAVED: Record<Decision, string> = {
  accepted: "Saved: yes.",
  edited: "Saved with your values.",
  rejected: "Saved: no. Nothing changed.",
};

function savedWords(issue: Issue, decision: Decision, askTeam = false): string {
  const what = issue.suggested_fix ? SAVED[decision] : "Saved. Nothing changed.";
  return askTeam ? `${what} The team is asked to check it: see “Suggestions”.` : what;
}

export function useReview(plan: Microplan, onChange: () => Promise<void>) {
  const { data, error, refresh } = usePlanData(plan.id);
  const outlines = useLoad(() => api.outlines(plan.id), [plan.id]);
  const [version, setVersion] = useState(0); // counts changes, so that side panels load again
  const buildings = useLoad(() => api.buildings(plan.id), [plan.id], version);
  const action = useAction();
  const [saved, setSaved] = useState<Saved | null>(null);
  const summary = data?.summary;
  const dataset = buildings.data?.is_on ? buildings.data.dataset : null;

  const changed = async (what: string, issueId: string | null = null) => {
    // First the new numbers, then the note about them: it compares the two.
    const before = summary?.totals ?? [];
    await refresh();
    setSaved({ what, before, issueId });
    setVersion((v) => v + 1);
    await onChange();
  };

  return {
    data,
    error: action.error ?? error,
    busy: action.busy,
    outlines: outlines.data ?? NONE,
    credit: dataset ? `${dataset.label}, ${dataset.data_year}` : null,
    version,
    saved,
    editable: summary?.status === "issue_review" && summary.is_current,
    changed,
    decide: async (issue: Issue, decision: Decision, answer?: Answer) => {
      await action.run(async () => {
        await api.decideIssue(plan.id, issue.id, decision, answer);
        await changed(savedWords(issue, decision, answer?.askTeam), issue.id);
      });
    },
    /** True when the question is open again. */
    undo: async (issueId: string) => {
      const done = await action.run(async () => {
        await api.undoDecision(plan.id, issueId);
        await changed("Taken back. The question is open again.");
        return true;
      });
      return done === true;
    },
    /** Something that changes no number: asking the team, and taking an item off its list. */
    run: action.run,
  };
}

export type Review = ReturnType<typeof useReview>;
