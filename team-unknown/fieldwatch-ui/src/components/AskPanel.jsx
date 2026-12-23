// Ask FieldWatch: a panel beside every page. The AI reads only the question,
// after the engine has taken out worker codes, areas and flag numbers, and
// picks a lookup. The engine runs it in the user's own areas and writes the
// answer. Nothing typed here changes a flag, and nothing is kept.

import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useAnswer, useAreaName, useAreaNames, useQuestions } from "../hooks/fieldwatch/index.js";
import { REASONS } from "../utils/constants.js";
import { formatDate, withAreaNames } from "../utils/format.js";
import { Button, Notice, SeverityTag, StatusTag } from "./ui.jsx";
import "../styles/ask.css";

const GROUP_HEAD = {
  WORKERS: "Worker", AREAS: "Area", SUBAREAS: "Area", SUPERVISORS: "Supervisor", PROBLEMS: "Problem", DAYS: "Day", STATUSES: "Status", SEVERITIES: "Severity",
  DISMISSAL_REASONS: "Reason",
};
const groupName = {
  DISMISSAL_REASONS: (name) => REASONS[name] || name, DAYS: (name) => formatDate(name),
  STATUSES: (name) => <StatusTag status={name} />, SEVERITIES: (name) => <SeverityTag severity={name} />,
};

/** The engine writes areas as codes; people know them by name. */
function useNamed() {
  const names = useAreaNames();
  return (text) => withAreaNames(text, names);
}

function Flags({ flags }) {
  const nameOf = useAreaName();
  return (
    <ul className="fw-ask-flags">
      {flags.map((f) => (
        <li key={f.id}>
          <Link to={`/flags/${f.id}`}>#{f.id} {f.title}</Link>
          <div className="tags"><SeverityTag severity={f.severity} /> <StatusTag status={f.status} /></div>
          <div className="fw-small">
            {f.workerName || f.workerRef || "Whole area"} · {nameOf(f.areaPath)} · {formatDate(f.day)} · measured <b>{f.measured}</b>, limit {f.threshold}
          </div>
          <div className="fw-small fw-muted">Possible innocent reason: {f.innocentReason}</div>
        </li>
      ))}
    </ul>
  );
}

function Groups({ show, groups }) {
  const nameOf = useAreaName();
  const kinds = ["WORKERS", "AREAS", "SUBAREAS"].includes(show);
  return (
    <div className="fw-table-wrap" tabIndex={0} role="region" aria-label="Result">
      <table className="fw-table">
        <thead><tr><th scope="col">{GROUP_HEAD[show]}</th><th scope="col" className="r">Flags</th><th scope="col" className="r">High</th><th scope="col" className="r">Overdue</th><th scope="col">Open one</th></tr></thead>
        <tbody>
          {groups.map((g) => (
            <tr key={g.name}>
              <th scope="row">
                {groupName[show]?.(g.name) ?? (GROUP_HEAD[show] === "Area" ? nameOf(g.name) : g.name)}
                {kinds && <div className="fw-small fw-muted">{g.problems.join("; ")}</div>}
              </th>
              <td className="r">{g.flags}</td>
              <td className="r">{g.high}</td>
              <td className="r">{g.overdue ?? 0}</td>
              <td>{g.flagIds.slice(0, 3).map((id) => <Link key={id} to={`/flags/${id}`} aria-label={`Flag ${id}`}>#{id} </Link>)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Buttons({ questions, disabled, pick }) {
  const named = useNamed();
  return (
    <div className="fw-ask-ready">
      {questions.map((s) => <button key={s.id} type="button" className="fw-btn small" disabled={disabled} onClick={() => pick(s)}>{named(s.text)}</button>)}
    </div>
  );
}

function Answer({ a, next }) {
  const named = useNamed();
  const rows = a.flags.length + a.groups.length;
  return (
    <>
      {a.hidden.length > 0 && (
        <Notice tone="warn" title="Some words were not used">
          {a.hidden.join(", ")}: this may be a name or a code we do not know, so the AI did not get it and the answer is not limited to it. Use a worker code, area or flag number.
        </Notice>
      )}
      <p><b>{named(a.text)}</b></p>
      {a.understood.length > 0 && <p className="fw-small fw-muted">Looked up: {named(a.understood.join(" · "))}</p>}
      {a.flags.length > 0 && <Flags flags={a.flags} />}
      {a.groups.length > 0 && <Groups show={a.show} groups={a.groups} />}
      {a.total > rows && rows > 0 && <p className="fw-small fw-muted">Showing {rows} of {a.total}.</p>}
      {next}
      <p className="fw-ask-sent fw-small">
        {a.sentToAi == null ? "No AI was used for this answer." : <>The AI read only this, and the names of our rules: <q>{a.sentToAi}</q></>}
      </p>
    </>
  );
}

function AskPanel({ info, refresh, talk, setTalk, onClose }) {
  const [question, setQuestion] = useState("");
  const input = useRef(null);
  const last = useRef(null);
  const ready = useRef(null);
  const ask = useAnswer();
  const named = useNamed();
  const { typed } = info;

  useEffect(() => { input.current?.focus(); refresh(); }, []); // the ready-made questions follow the flags, so they are read again each time
  useEffect(() => { last.current?.scrollIntoView?.({ block: "start" }); }, [talk]);

  const send = async (text, body) => {
    const key = performance.now();
    const put = (more) => setTalk((t) => t.map((x) => (x.key === key ? { ...x, ...more } : x)));
    setTalk((t) => [...t, { key, text }]);
    try {
      put({ answer: await ask.mutateAsync(body) });
    } catch (e) {
      put({ error: e.message });
    }
  };
  const pick = (s) => {
    if (typed && ready.current.open) {
      ready.current.open = false;
      ready.current.querySelector("summary").focus();
    }
    send(s.text, { readyMade: s.id });
  };
  const submit = (e) => {
    e.preventDefault();
    const text = question.trim();
    if (!text || ask.isPending) return;
    setQuestion("");
    // The questions before this one, so "only the high ones" is understood. Never the answers.
    const earlier = talk.slice(-3).map((t) => t.text);
    send(text, { text, ...(earlier.length && { earlier }) });
  };

  // Below this width the panel covers the page (ask.css), so it makes way for an opened flag.
  const opened = (e) => { if (e.target.closest("a") && window.innerWidth < 1100) onClose(); };

  return (
    <aside className="fw-ask" aria-labelledby="fw-ask-title" onClick={opened} onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <header>
        <h2 id="fw-ask-title">Ask FieldWatch</h2>
        <div className="fw-btn-row">
          {talk.length > 0 && <Button size="small" variation="link" label="New topic" disabled={ask.isPending} onClick={() => { setTalk([]); input.current?.focus(); }} />}
          <Button size="small" label="Close" onClick={onClose} />
        </div>
      </header>
      <div className="fw-ask-talk" aria-live="polite">
        <p className="fw-small">{typed ? "The AI reads only your question and the names of our rules. It never sees flags or answers." : "Typed questions are switched off. The questions below work without AI."}</p>
        {talk.map((t, i) => (
          <article key={t.key} ref={i === talk.length - 1 ? last : null} aria-label={named(t.text)}>
            <p className="you"><span className="fw-sr">You asked: </span>{named(t.text)}</p>
            {t.answer ? <Answer a={t.answer} next={i === talk.length - 1 && t.answer.next?.length > 0 && <Buttons questions={t.answer.next} disabled={ask.isPending} pick={pick} />} />
              : t.error ? <Notice tone="error">{t.error}</Notice> : <p className="fw-muted">Looking it up…</p>}
          </article>
        ))}
      </div>
      <footer>
        {/* Folded once a talk has started, so a small screen has room for the answer. */}
        <details ref={ready} open={!typed || talk.length === 0}>
          <summary>Ready-made questions</summary>
          <Buttons questions={info.Questions} disabled={ask.isPending} pick={pick} />
        </details>
        {typed && (
          <form onSubmit={submit}>
            <label htmlFor="fw-ask-q">Your question</label>
            <div className="row">
              <input id="fw-ask-q" ref={input} className="fw-input" maxLength={300} autoComplete="off" value={question} aria-describedby="fw-ask-hint"
                onChange={(e) => setQuestion(e.target.value)} />
              <Button variation="primary" type="submit" label="Ask" disabled={!question.trim() || ask.isPending} />
            </div>
            <p id="fw-ask-hint" className="fw-small fw-muted">Ask anything about this campaign in your areas and below. Please leave out people&apos;s names. A flag is a reason to look, not proof.</p>
          </form>
        )}
      </footer>
    </aside>
  );
}

/** The header button and its panel, for the page shell to place. */
export function useAsk(signedIn = true) {
  const { data: info, refetch } = useQuestions(signedIn); // null when the engine does not have the call yet; the button is then hidden
  const [open, setOpen] = useState(false);
  const [talk, setTalk] = useState([]); // { key, text, answer, error }, kept while the panel is closed
  const button = useRef(null);
  const close = () => { setOpen(false); button.current?.focus(); };
  if (!info) return { button: null, panel: null, open: false };
  return {
    open,
    button: (
      <button ref={button} type="button" className="fw-ask-open" aria-expanded={open} aria-label="Ask FieldWatch" onClick={() => (open ? close() : setOpen(true))}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M4 3h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1h-8l-5 4v-4H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zm4 5v1.6h8V8H8zm0 3.4V13h5v-1.6H8z" /></svg>
        <span aria-hidden="true">Ask</span>
      </button>
    ),
    panel: open ? <AskPanel info={info} refresh={refetch} talk={talk} setTalk={setTalk} onClose={close} /> : null,
  };
}
