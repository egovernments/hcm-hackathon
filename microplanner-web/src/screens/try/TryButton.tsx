// The way into "Try it out" from a step, and back to it after Apply. Only while the plan is built and not final.

import type { Microplan } from "../../api/types";
import { go, type Step } from "../../route";

export function TryButton({ plan, from }: { plan: Microplan; from: Step }) {
  if (plan.status !== "issue_review") return null;
  return (
    <button
      className="s"
      title="Other figures for this plan, and what they would give"
      onClick={() => go({ page: "try", id: plan.id, from })}
    >
      Try it out
    </button>
  );
}
