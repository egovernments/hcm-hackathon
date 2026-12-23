// One flag: what happened in plain words, what to check, the evidence, possible explanations, and the decision beside it.
import { useMemo, useState, type FormEvent } from "react";
import { api } from "../api/client";
import type { FlagDetail } from "../api/types";
import { Chip, Disclosure, ErrorNote, SeverityMark, Skeleton, useAction, useLoad } from "../components/ui";
import { evidenceRows } from "../lib/evidence";
import { ruleName, shortTitle, why } from "../lib/explain";
import { clock, humanize, num, wallClock } from "../lib/format";
import { ACTIVE, CHANNEL, DELIVERY } from "../labels";
import { useLive } from "../live";
import { hrefFor } from "../route";
import { Decision } from "./Decision";
import { EvidencePicture } from "./Evidence";
import { Checks, Explanations, useInvestigation } from "./Investigation";

function Comment({ id, onAdded }: { id: number; onAdded: () => void }) {
  const [note, setNote] = useState("");
  const { offline } = useLive();
  const action = useAction();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void action.run(async () => {
      await api.comment(id, note.trim());
      setNote("");
      onAdded();
    });
  };
  return (
    <form onSubmit={submit} className="commentform">
      <label className="f">
        Add a comment
        <textarea className="i" rows={2} value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} />
      </label>
      <ErrorNote error={action.error} />
      <button className="s" disabled={!note.trim() || action.busy || offline}>
        {action.busy ? "Adding…" : "Add comment"}
      </button>
    </form>
  );
}

const DONE: Record<string, string> = {
  CREATED: "Flag raised",
  IN_REVIEW: "Review started",
  VALIDATED: "Confirmed as real",
  ACTION_TAKEN: "Action recorded",
  CLOSED: "Closed",
  DISMISSED: "Dismissed",
  COMMENT: "Comment",
};

function History({ d, onAdded }: { d: FlagDetail; onAdded: () => void }) {
  return (
    <section className="c pad history" aria-label="History">
      <h2>History</h2>
      <ol className="log">
        {d.audit.map((a, i) => (
          <li key={i} title={`Recorded at ${wallClock(a.ts_wall)} real time`}>
            <span className="seq">{clock(a.ts_sim)}</span>
            <span>
              {DONE[a.action] ?? humanize(a.action)}
              {a.actor !== "system" && <span className="muted"> by {a.actor}</span>}
              {a.note && a.action !== "CREATED" && <span className="note-text">{a.note}</span>}
            </span>
          </li>
        ))}
      </ol>
      <Comment id={d.flag.id} onAdded={onAdded} />
    </section>
  );
}

function More({ d }: { d: FlagDetail }) {
  return (
    <Disclosure summary="All the numbers, activity and alerts">
      <h3>The rule</h3>
      <p>
        {d.rule.description} <span className="muted">Rule version {d.flag.rule_version}.</span>
      </p>
      <h3>Numbers</h3>
      <dl className="kv">
        {evidenceRows(d.flag.evidence).map((r) => (
          <div key={r.label}>
            <dt>{r.label}</dt>
            <dd>{r.value}</dd>
          </div>
        ))}
        <div>
          <dt>Happened, then flagged</dt>
          <dd>
            {clock(d.flag.event_ts)}, {clock(d.flag.flagged_sim)}
          </dd>
        </div>
      </dl>
      {d.alerts.length > 0 && (
        <>
          <h3>Alerts for this flag</h3>
          <ul className="list">
            {d.alerts.map((a, i) => {
              const s = DELIVERY[a.status] ?? { text: a.status, tone: "grey" as const };
              return (
                <li key={i}>
                  {CHANNEL[a.channel] ?? a.channel} to {a.recipient_id} <Chip tone={s.tone}>{s.text}</Chip>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {d.recent.length > 0 && (
        <>
          <h3>Latest recorded activity</h3>
          <div className="scroll">
            <table className="t">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Kind</th>
                  <th>Household</th>
                  <th className="r">Quantity</th>
                </tr>
              </thead>
              <tbody>
                {d.recent.map((e, i) => (
                  <tr key={i}>
                    <td>{clock(e.ts)}</td>
                    <td>{humanize(e.kind)}</td>
                    <td>{e.household_id ?? "-"}</td>
                    <td className="r">{typeof e.qty !== "number" ? "-" : num(e.qty, 1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Disclosure>
  );
}

/** Mount with key={id}: every flag starts fresh, so one flag's note can never end up on another. */
export function FlagView({ id, onNext }: { id: number; onNext: (() => void) | null }) {
  const { state } = useLive();
  // Load again when the live list says this flag moved on or was raised or lowered.
  const row = state?.flags.find((f) => f.id === id);
  const q = useLoad(() => api.flag(id), [id], `${row?.status}/${row?.severity}/${row?.title}`);
  const inv = useInvestigation(id);
  const d = q.data;
  const others = useMemo(() => d?.other_flags_for_worker.filter((f) => ACTIVE.includes(f.status)) ?? [], [d]);
  if (!d || !state)
    return (
      <div className="c pad">
        {q.error ? (
          <ErrorNote error={q.error} onRetry={() => void q.reload()} />
        ) : (
          <div role="status" aria-label="Loading the flag">
            <Skeleton lines={6} />
          </div>
        )}
      </div>
    );

  return (
    <div className="flagview">
      <div className="fv-main">
        <header className="c pad">
          <div className="facts-line">
            <SeverityMark severity={d.flag.severity} />
            <span>{ruleName(d.flag.rule_id)}</span>
            <span>
              Flag {d.flag.id}, raised {clock(d.flag.flagged_sim)}
            </span>
          </div>
          <h1 className="flagtitle">{shortTitle(d.flag)}</h1>
          <p className="why">{why(d)}</p>
          {others.length > 0 && (
            <p className="also">
              {d.worker.id} has {others.length === 1 ? "another flag" : `${others.length} other flags`} to handle, so
              ask about {others.length === 1 ? "both" : "them together"}:{" "}
              {others.map((f) => (
                <a key={f.id} href={hrefFor({ page: "flags", flag: f.id })}>
                  {shortTitle(f)}
                </a>
              ))}
            </p>
          )}
        </header>
        <Checks inv={inv} />
        <section className="c pad" aria-label="The evidence">
          <h2>The evidence</h2>
          <EvidencePicture d={d} shift={state.shift} />
          <More d={d} />
        </section>
        <Explanations inv={inv} />
      </div>
      <aside>
        <Decision detail={d} onChange={q.setData} reload={q.reload} onNext={onNext} />
        <History d={d} onAdded={() => void q.reload()} />
      </aside>
    </div>
  );
}
