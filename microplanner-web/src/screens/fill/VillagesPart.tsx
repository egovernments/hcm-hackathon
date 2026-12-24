import { Fragment, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { Answers, AskedVillage, Layout, Question, Values } from "../../api/collectTypes";
import {
  addNamed,
  isPosition,
  missingOf,
  NAME,
  removeListed,
  sameName,
  setEmpty,
  setListed,
  setVillage,
  siteNames,
  type Problem,
} from "../../lib/answers";
import { valueInWords } from "../../lib/answerWords";
import { FormArea } from "../../lib/healthArea";
import { plural } from "../../labels";
import { AddByName } from "./AddByName";
import { FarFromLast } from "./FarFromLast";
import { Questions } from "./Questions";

const IN_SHORT = 3; // answers below the name of a village
const SEARCH_FROM = 10; // villages; fewer are found by looking

interface Props {
  layout: Layout;
  villages: AskedVillage[];
  answers: Answers;
  warningPercent: number;
  /** What is still missing or wrong. */
  problems: Problem[];
  /** The village to open at first; null: the first one that is not done. */
  first: string | null;
  /** The bar below, with the way to the next village that is not done. */
  bar: (next?: { name: string; go: () => void }) => ReactNode;
  onChange: (answers: Answers) => void;
}

/** A village on the page: HCM's by their code, the added ones by their place in the list. */
interface Row {
  id: string;
  name: string;
  values: Values;
  isEmpty: boolean;
  questions: Question[];
  /** HCM's village; null: added by the person. */
  village: AskedVillage | null;
  problem: Problem | undefined;
  onValues: (values: Values) => void;
}

/**
 * The villages HCM knows and the ones it does not know, and the questions about one of them: beside the list on a
 * computer, below its name on a phone.
 */
export function VillagesPart({ layout, villages, answers, warningPercent, problems, first, bar, onChange }: Props) {
  const rows: Row[] = [
    ...villages.map((v) => ({
      id: v.code,
      name: v.name,
      values: answers.villages[v.code] ?? {},
      isEmpty: answers.empty.includes(v.code),
      questions: layout.villages,
      village: v,
      problem: problems.find((p) => p.part === "villages" && p.item === v.code),
      onValues: (values: Values) => onChange(setVillage(answers, v.code, values)),
    })),
    ...answers.new_villages.map((values, index) => ({
      id: `new-${index}`,
      name: String(values[NAME] ?? ""),
      values,
      isEmpty: false,
      questions: layout.new_villages,
      village: null,
      problem: problems.find((p) => p.part === "new_villages" && p.item === index),
      onValues: (next: Values) => onChange(setListed(answers, "new_villages", index, next)),
    })),
  ];
  const area = useContext(FormArea);
  const [chosen, setChosen] = useState<string | null>(() => first ?? rows.find((r) => r.problem)?.id ?? null);
  const open = rows.find((r) => r.id === chosen) ?? rows[0];
  const at = open ? rows.indexOf(open) : 0;
  const next = [...rows.slice(at + 1), ...rows.slice(0, at)].find((r) => r.problem);

  const [search, setSearch] = useState("");
  const isShown = (row: Row) => row === open || sameStart(row.name, search);

  const openButton = useRef<HTMLButtonElement>(null);
  const questions = useRef<HTMLDivElement>(null);
  const [byClick, setByClick] = useState(false);
  useEffect(() => {
    if (!byClick && !first) return; // the page has just opened: stay at its top
    const isBelow = openButton.current?.offsetLeft === questions.current?.offsetLeft; // a phone
    openButton.current?.scrollIntoView?.({ block: isBelow ? "start" : "nearest" });
  }, [chosen, byClick, first]);
  const show = (id: string) => {
    setByClick(true);
    setChosen(id);
  };
  const goOn = () => {
    if (!next) return;
    show(next.id);
    // With a keyboard one types on at once; on a phone the keyboard would cover the village.
    if (window.matchMedia?.("(pointer: fine)").matches)
      requestAnimationFrame(() =>
        questions.current?.querySelector<HTMLElement>(".fields input, .fields select")?.focus(),
      );
  };

  return (
    <>
      <div className="villages" style={{ gridTemplateRows: `repeat(${rows.length + 1}, auto) 1fr` }}>
        {rows.length > SEARCH_FROM && (
          <input
            className="i find-village"
            type="search"
            aria-label="Find a village"
            placeholder="Find a village"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        )}
        {rows.filter(isShown).map((row) => (
          <Fragment key={row.id}>
            <button
              ref={row === open ? openButton : undefined}
              type="button"
              className="village"
              aria-current={row === open ? "true" : undefined}
              onClick={() => show(row.id)}
            >
              <span className="grow">
                {row.name}
                <span className="in-short">{inShort(row)}</span>
              </span>
              {!row.problem && (
                <span className="done-mark" role="img" aria-label="Done">
                  ✓
                </span>
              )}
            </button>
            {row === open && (
              <div
                ref={questions}
                className="c village-form"
                role="group"
                aria-label={`About ${row.name}`}
                style={{ gridRowEnd: rows.length + 3 }}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" || !(e.target instanceof HTMLInputElement) || row.problem) return;
                  e.preventDefault();
                  goOn();
                }}
              >
                <div className="village-head">
                  <h2>{row.name}</h2>
                  {row.village ? (
                    <label className="row tight">
                      <input
                        type="checkbox"
                        aria-label={`Nobody lives in ${row.name}`}
                        checked={row.isEmpty}
                        onChange={(e) => onChange(setEmpty(answers, row.id, e.target.checked))}
                      />
                      Nobody lives there
                    </label>
                  ) : (
                    <button
                      type="button"
                      className="q"
                      aria-label={`Remove ${row.name}`}
                      onClick={() => onChange(removeListed(answers, "new_villages", at - villages.length))}
                    >
                      Remove
                    </button>
                  )}
                </div>
                {!row.isEmpty && (
                  <>
                    <WhatIsLeft row={row} />
                    <Questions
                      questions={row.questions}
                      values={row.values}
                      about={row.name}
                      sites={siteNames(answers)}
                      onChange={row.onValues}
                    />
                    {row.village && (
                      <FarFromLast values={row.values} village={row.village} warningPercent={warningPercent} />
                    )}
                  </>
                )}
              </div>
            )}
          </Fragment>
        ))}
      </div>
      <h3 className="gap-above-lg">Is a village missing?</h3>
      <p className="muted flush">
        Add a village of {area?.name ?? "your health area"} that is not in the list. HCM does not know it yet, so we
        also ask where it is.
      </p>
      <AddByName
        label="Name of the village"
        button="Add the village"
        taken={rows.map((r) => r.name)}
        onAdd={(name) => {
          show(`new-${answers.new_villages.length}`);
          onChange(addNamed(answers, "new_villages", name));
        }}
      />
      {bar(next && { name: next.name, go: goOn })}
    </>
  );
}

/** Whether this village is done, before its questions. */
function WhatIsLeft({ row }: { row: Row }) {
  const left = missingOf(row.questions, row.values);
  if (!row.problem) return <p className="answers-left done">✓ Every required answer is given</p>;
  return (
    <p className="answers-left">
      {left.length ? `${plural(left.length, "required answer")} left: ${left.join(", ")}` : row.problem.text}
    </p>
  );
}

/** "Baya Mongo" is found with "bay" and with "mon". */
function sameStart(name: string, search: string): boolean {
  const typed = search.trim();
  if (!typed) return true;
  const words = name.split(/\s+/);
  return words.some((_, from) => sameName(words.slice(from).join(" ").slice(0, typed.length), typed));
}

/** "170 people, Health post, 2.5 km"; what is wrong once something was filled in; nothing before that. */
function inShort({ isEmpty, questions, values, problem }: Row): string {
  if (isEmpty) return "Nobody lives there";
  const given = questions.filter((q) => values[q.key] !== undefined);
  if (problem) return given.length ? problem.text : "";
  return given
    .filter((q) => !isPosition(q)) // says nothing to a person
    .slice(0, IN_SHORT)
    .map((q) => [valueInWords(q, values[q.key]), q.unit].filter(Boolean).join(" "))
    .join(", ");
}
