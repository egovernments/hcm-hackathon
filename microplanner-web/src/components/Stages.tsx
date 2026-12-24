// The way through a plan: four stages, and the pages of the first one while the user is in it.

import type { Microplan } from "../api/types";
import { go, STAGES, STEPS, stepName, type Step } from "../route";

const SUBS: Record<string, string> = {
  Files: "Add and match",
  Plan: "Nets, teams, trips",
  Review: "Answer by topic",
  Finish: "Check, send, print",
};

function subOf(stage: string, plan: Microplan | null): string {
  if (stage === "Finish" && plan?.status === "final") return "The plan is final";
  if (stage === "Plan" && plan && ["draft", "mapping_review"].includes(plan.status)) return "Not built yet";
  return SUBS[stage] ?? "";
}

export function Stages({
  plan,
  current,
  open,
}: {
  plan: Microplan | null;
  /** Empty: a page that is no step, such as "Compare scenarios". */
  current: Step | "setup" | null;
  open: ReadonlySet<Step>;
}) {
  const now = STAGES.findIndex((s) => current !== null && s.steps.includes(current));
  const pages = STAGES[now]?.steps ?? [];
  const goTo = (step: Step) => plan && go({ page: "plan", id: plan.id, step });
  return (
    <>
      <nav className="stages" aria-label="Progress">
        {STAGES.map((stage, index) => {
          const target = stage.steps.find((s): s is Step => s !== "setup" && open.has(s));
          const isNow = index === now;
          // Going on does not mean that every topic is answered: Review is only done once the plan is final.
          const isFinal = plan?.status === "final";
          const done = !isNow && (isFinal || (index < now && stage.name !== "Review"));
          return (
            <button
              key={stage.name}
              className={`stage ${isNow ? "now" : done ? "done" : ""}`}
              disabled={!plan || !target}
              aria-current={isNow ? "step" : undefined}
              aria-label={stage.name}
              onClick={() => target && !isNow && goTo(target)}
            >
              <span className="mark" aria-hidden="true">
                {done ? "✓" : ""}
              </span>
              <span>
                <span className="block">{stage.name}</span>
                <span className="muted small light">{subOf(stage.name, plan)}</span>
              </span>
            </button>
          );
        })}
      </nav>
      {plan && pages.length > 1 && (
        <nav className="pages" aria-label="Pages of this stage">
          {STEPS.filter((s) => s.step !== "setup" && pages.includes(s.step)).map(({ step }) => (
            <button
              key={step}
              className="q small"
              disabled={!open.has(step as Step)}
              aria-current={step === current ? "page" : undefined}
              onClick={() => goTo(step as Step)}
            >
              {stepName(step as Step)}
            </button>
          ))}
        </nav>
      )}
    </>
  );
}
