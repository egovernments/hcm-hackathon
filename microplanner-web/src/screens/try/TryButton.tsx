// The way into comparing scenarios, from the final check: the last chance to try other figures before the plan
// becomes final. Back to the final check after Apply. Only while the plan is built and not final.

import type { Microplan } from "../../api/types";
import { go, type Step } from "../../route";

export function TryButton({ plan, from }: { plan: Microplan; from: Step }) {
  if (plan.status !== "issue_review") return null;
  return (
    <button
      className="s"
      title="Try other figures for this plan, compare scenarios, and go ahead with one"
      onClick={() => go({ page: "try", id: plan.id, from })}
    >
      Compare scenarios before finalising
    </button>
  );
}
