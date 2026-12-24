// The form as the person in the field sees it: sites, villages, check and send. The page behind a link and "Try the
// form" of the planner both use it, so the planner sees nothing else than they do.

import { useMemo, useState, type ReactNode } from "react";
import type { Answers, AskedVillage, Layout } from "../../api/collectTypes";
import { asksSites, problemsOf, villageCount, type Problem } from "../../lib/answers";
import { plural } from "../../labels";
import { SitesPart } from "./SitesPart";
import { VillagesPart } from "./VillagesPart";

type Part = "sites" | "villages" | "send";
const PART_NAMES: Record<Part, string> = { sites: "Sites", villages: "Villages", send: "Check and send" };

interface Props {
  layout: Layout;
  villages: AskedVillage[];
  answers: Answers;
  warningPercent: number;
  onChange: (answers: Answers) => void;
  /** Above the first part only: on the other parts there is no room to spare on a phone. */
  message?: ReactNode;
  /** Whether everything is saved. */
  status: ReactNode;
  /** The last part. `onShow` goes to where something is missing. */
  send: (problems: Problem[], onShow: (problem: Problem) => void) => ReactNode;
  /** Another part is open: go to its top. */
  onPart: () => void;
}

export function FormParts({
  layout,
  villages,
  answers,
  warningPercent,
  onChange,
  message,
  status,
  send,
  onPart,
}: Props) {
  const parts: Part[] = asksSites(layout) ? ["sites", "villages", "send"] : ["villages", "send"];
  const [chosen, setChosen] = useState<Part>(parts[0] ?? "villages");
  const part = parts.includes(chosen) ? chosen : "villages"; // the planner took the sites out of the form
  const [first, setFirst] = useState<string | null>(null); // the village to open, after "Go there"
  const problems = useMemo(() => problemsOf(answers, layout, villages), [answers, layout, villages]);
  const next = parts[parts.indexOf(part) + 1];
  const { done, all } = villageCount(problems, villages, answers);

  const open = (to: Part, village: string | null = null) => {
    setFirst(village);
    setChosen(to);
    onPart();
  };
  const show = (problem: Problem) => {
    if (problem.part === "sites") open("sites");
    else open("villages", problem.part === "villages" ? String(problem.item) : `new-${problem.item}`);
  };

  // One button at the same place all the time: the next village, and after the last one the next part.
  const bar = (village?: { name: string; go: () => void }) => {
    const onward = village
      ? { text: village.name, go: village.go }
      : next && { text: PART_NAMES[next].toLowerCase(), go: () => open(next) };
    return (
      <div className="save-bar">
        <div className="progress" aria-hidden="true">
          <div style={{ width: `${(done / Math.max(1, all)) * 100}%` }} />
        </div>
        <div className="row tight">
          <span className="grow small" role="status">
            <strong>
              {done} of {plural(all, "village")} done.
            </strong>{" "}
            {status}
          </span>
          {onward && (
            <button type="button" className="b" onClick={onward.go}>
              Next: {onward.text}
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="form-box">
      <nav className="tabs parts" aria-label="Parts of the form">
        {parts.map((p, index) => (
          <button key={p} type="button" aria-current={p === part ? "step" : undefined} onClick={() => open(p)}>
            {index + 1}. {PART_NAMES[p]}
          </button>
        ))}
      </nav>
      {part === parts[0] && message}
      {part === "sites" && <SitesPart layout={layout} answers={answers} onChange={onChange} />}
      {part === "send" && send(problems, show)}
      {part === "villages" ? (
        <VillagesPart {...{ layout, villages, answers, warningPercent, problems, first, bar, onChange }} />
      ) : (
        bar()
      )}
    </div>
  );
}
