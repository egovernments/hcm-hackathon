// Step 3 of a plan from the field: who answers, their links, how far they are, and the plan from what is accepted.
// Nothing is sent from here: the planner copies the messages and sends them the way they like.

import { useEffect, useMemo, useState } from "react";
import { collectApi } from "../../api/collect";
import type { CollectArea, Collection } from "../../api/collectTypes";
import type { Microplan } from "../../api/types";
import { CopyButton } from "../../components/CopyButton";
import { ErrorNote, Spinner, useAction, useLoad } from "../../components/ui";
import { Working } from "../../components/Working";
import {
  allMessages,
  GROUPS,
  inOrder,
  isShown,
  progressInWords,
  progressOf,
  whatIsMissing,
  type Filter,
} from "../../lib/collect";
import { plural } from "../../labels";
import { go } from "../../route";
import { CheckFigures } from "../CheckFigures";
import { AnswerReview } from "./AnswerReview";
import { AreaPanel } from "./AreaPanel";
import { AreasMap } from "./AreasMap";
import { AreaTable } from "./AreaTable";
import { DeadlineForm, DeadlineLine } from "./Deadline";
import { KnownPeople } from "./KnownPeople";
import { Legend } from "./Legend";
import { NobodyCanAnswer } from "./NobodyCanAnswer";
import { PeopleFile } from "./PeopleFile";
import { Tiles } from "./Tiles";

const LOOK_AGAIN_MS = 15_000; // answers come in while the planner looks
const ONLY_HERE = ["localhost", "127.0.0.1"];

interface Props {
  plan: Microplan;
  /** The health area whose answer is open; it is in the address, so "back" works. */
  area?: string;
  onChange: () => Promise<void>;
}

export function AnswersStep({ plan, area, onChange }: Props) {
  const loaded = useLoad(() => collectApi.collection(plan.id), [plan.id]);
  const { reload } = loaded;
  useEffect(() => {
    const timer = setInterval(() => void reload(), LOOK_AGAIN_MS);
    return () => clearInterval(timer);
  }, [reload]);

  const collection = loaded.data;
  if (!collection) return loaded.error ? <ErrorNote error={loaded.error} /> : <Spinner label="Loading the answers…" />;
  const open = (id?: string) => go({ page: "plan", id: plan.id, step: "answers", ...(id ? { area: id } : {}) });
  const chosen = collection.areas.find((a) => a.id === area);
  if (chosen) return <AnswerReview plan={plan} area={chosen} onBack={() => open()} onChange={reload} />;
  return (
    <>
      <ErrorNote error={loaded.error} />
      <Overview
        plan={plan}
        collection={collection}
        onCollection={loaded.setData}
        onReload={reload}
        onOpen={open}
        onChange={onChange}
      />
    </>
  );
}

/** Every health area: the numbers, the list and the map. All three show the same choice. The rest is in the panel. */
function Overview({
  plan,
  collection,
  onCollection,
  onReload,
  onOpen,
  onChange,
}: {
  plan: Microplan;
  collection: Collection;
  onCollection: (collection: Collection) => void;
  onReload: () => Promise<void>;
  onOpen: (areaId: string) => void;
  onChange: () => Promise<void>;
}) {
  const { areas } = collection;
  const { nobody } = progressOf(areas);
  const hasPlan = plan.status === "issue_review" || plan.status === "final";
  const making = useBuild(plan, onChange);
  const [checksFigures, setChecksFigures] = useState(false); // once, before the first plan
  const outlines = useLoad(() => collectApi.map(plan.id), [plan.id]);
  const loadedFacts = useLoad(() => collectApi.facts(plan.id), [plan.id]);
  // Who could answer changes when somebody says "not my area", so it is asked again then.
  const known = useLoad(() => collectApi.candidates(plan.id), [plan.id], nobody);
  const [askDay, setAskDay] = useState(collection.deadline === null); // stays open after the day is chosen
  const [filter, setFilter] = useState<Filter | null>(null);
  const [panel, setPanel] = useState<string | null>(null);
  const [lit, setLit] = useState<string | null>(null);

  const facts = useMemo(() => new Map((loadedFacts.data ?? []).map((f) => [f.boundary_code, f])), [loadedFacts.data]);
  const candidates = useMemo(() => new Map((known.data ?? []).map((k) => [k.boundary_code, k.people])), [known.data]);
  const messages = useMemo(() => allMessages(areas, collection), [areas, collection]);
  const listed = useMemo(() => inOrder(areas).filter((a) => isShown(a, filter)), [areas, filter]);
  const shown = useMemo(() => new Set(listed.map((a) => a.id)), [listed]);
  const openPanel = (id: string) => {
    setPanel(id);
    setLit(null); // the panel says it all; no card behind it
  };
  const inPanel = areas.find((a) => a.id === panel);
  const hasMap = outlines.data !== null && outlines.data.features.length > 0;

  return (
    <>
      <div className="answers-head">
        <div>
          <h1>Answers from the field</h1>
          <p className="lead flush">{progressInWords(areas)}.</p>
          {collection.deadline && !askDay && (
            <DeadlineLine deadline={collection.deadline} onChange={() => setAskDay(true)} />
          )}
        </div>
        {!checksFigures && (
          <Build
            {...{ plan, areas, hasPlan }}
            busy={making.busy}
            onBuild={() => (hasPlan ? void making.build() : setChecksFigures(true))}
          />
        )}
      </div>
      {checksFigures ? (
        <div className="spaced">
          <CheckFigures plan={plan} onBuild={making.build} building={making.busy} />
          <button className="q" disabled={making.busy} onClick={() => setChecksFigures(false)}>
            Not yet, back to the answers
          </button>
        </div>
      ) : (
        making.busy && <Working title="Making the plan again…" detail="That can take up to a minute." />
      )}
      <ErrorNote error={making.error} />
      {whatIsMissing(collection) === "form" ? (
        <div className="spaced">
          <NobodyCanAnswer plan={plan} collection={collection} />
        </div>
      ) : (
        askDay && (
          <div className="spaced">
            <DeadlineForm {...{ plan, collection }} onSaved={onCollection} onDone={() => setAskDay(false)} />
          </div>
        )
      )}
      <KnownPeople {...{ plan, areas, candidates }} onFilled={onCollection} />
      <Tiles areas={areas} facts={facts} filter={filter} onFilter={setFilter} />
      <ErrorNote error={outlines.error ?? loadedFacts.error ?? known.error} />
      <div className={hasMap ? "list-and-map" : ""}>
        <div>
          <div className="c scroll">
            {(filter || messages.length > 1) && (
              <div className="row rows-note">
                <span className="grow">
                  {!filter && <span className="muted">{messages.length} links are ready to send</span>}
                  {filter && (
                    <>
                      Only <strong>{filter === "late" ? "late" : GROUPS[filter].text.toLowerCase()}</strong>:{" "}
                      {listed.length} of {areas.length}{" "}
                      <button className="q" onClick={() => setFilter(null)}>
                        Show all
                      </button>
                    </>
                  )}
                </span>
                {messages.length > 1 && (
                  <CopyButton text={messages.join("\n\n")}>{`Copy all ${messages.length} messages`}</CopyButton>
                )}
              </div>
            )}
            <AreaTable
              {...{ collection, facts, candidates, lit }}
              areas={listed}
              onLit={setLit}
              onPanel={(a) => openPanel(a.id)}
              onAnswer={(a) => onOpen(a.id)}
            />
          </div>
          <PeopleFile plan={plan} missing={nobody} onDone={onReload} />
          {messages.length > 0 && (
            <p className="muted small gap-above">
              Nothing is sent from here: copy a message and send it yourself. Each link is only for its person.
              {ONLY_HERE.includes(window.location.hostname) && (
                <strong> For now the links open only on this computer, because the app runs on it.</strong>
              )}
            </p>
          )}
        </div>
        {hasMap && outlines.data && (
          <section className="map-side" aria-label="Map of the health areas">
            <AreasMap
              {...{ areas, collection, facts, shown, lit }}
              outlines={outlines.data}
              onLit={setLit}
              onPick={(a) => openPanel(a.id)}
            />
            <Legend areas={areas} filter={filter} onFilter={setFilter} />
          </section>
        )}
      </div>
      {inPanel && (
        <AreaPanel
          key={inPanel.id}
          {...{ plan, collection }}
          area={inPanel}
          facts={facts.get(inPanel.boundary_code)}
          candidates={candidates.get(inPanel.boundary_code) ?? []}
          onChange={onReload}
          onOpenAnswer={() => onOpen(inPanel.id)}
          onClose={() => setPanel(null)}
        />
      )}
    </>
  );
}

/** Makes the plan from what is accepted, and opens it. */
function useBuild(plan: Microplan, onChange: () => Promise<void>) {
  const { busy, error, run } = useAction();
  const build = async () => {
    const done = await run(() => collectApi.build(plan.id));
    if (!done) return;
    await onChange();
    go({ page: "plan", id: plan.id, step: "plan" });
  };
  return { busy, error, build };
}

/** The button for the plan, and what it means now. */
function Build({
  plan,
  areas,
  hasPlan,
  busy,
  onBuild,
}: {
  plan: Microplan;
  areas: CollectArea[];
  hasPlan: boolean;
  busy: boolean;
  onBuild: () => void;
}) {
  const { accepted, notInPlan } = progressOf(areas);
  const missing = areas.length - accepted;
  const say = (): string => {
    if (plan.status === "final") return "The plan is final. Open it again on the Final plan page to add more answers.";
    if (accepted === 0) return "Accept at least one answer, then you can make the plan.";
    if (hasPlan && notInPlan) return `${plural(notInPlan, "accepted answer")} not in the plan yet.`;
    if (hasPlan) return "Every accepted answer is in the plan.";
    if (missing === 0) return "Everybody has answered.";
    return `${accepted} accepted. You need not wait: the other ${missing} are marked as missing and can join later.`;
  };
  return (
    <div className="build">
      <button
        className={!hasPlan || notInPlan ? "b" : "s"}
        disabled={accepted === 0 || plan.status === "final" || busy}
        onClick={onBuild}
      >
        {busy ? "Making the plan…" : hasPlan ? "Make the plan again" : "Build my first plan"}
      </button>
      <p className="muted small flush">{say()}</p>
    </div>
  );
}
