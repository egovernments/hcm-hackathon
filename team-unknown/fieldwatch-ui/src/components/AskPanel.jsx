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

const ICONS = {
  ask: "M4 3h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1h-8l-5 4v-4H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zm4 5v1.6h8V8H8zm0 3.4V13h5v-1.6H8z",
  close: "M6.4 5 12 10.6 17.6 5 19 6.4 13.4 12l5.6 5.6-1.4 1.4-5.6-5.6L6.4 19 5 17.6l5.6-5.6L5 6.4z",
  send: "M3 20.5v-6.8L13 12 3 10.3V3.5L22 12z",
  go: "M9 5.5 15.5 12 9 18.5 7.6 17.1 12.7 12 7.6 6.9z",
  shield: "M12 2 4 5v6c0 5 3.4 9.6 8 11 4.6-1.4 8-6 8-11V5zm-1.2 14L7 12.2l1.4-1.4 2.4 2.4 4.8-4.8L17 9.8z",
};
const Icon = ({ name }) => <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d={ICONS[name]} /></svg>;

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
          <Link to={`/flags/${f.id}`}>{f.title} <span className="fw-num">#{f.id}</span></Link>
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
  // What each is flagged for, unless it is the same one thing all the way down.
  const kinds = ["WORKERS", "AREAS", "SUBAREAS"].includes(show) && (groups.length === 1 || new Set(groups.map((g) => g.problems.join("; "))).size > 1);
  return (
    <div className="fw-table-wrap" tabIndex={0} role="region" aria-label="Result">
      <table className="fw-table">
        <thead><tr><th scope="col">{GROUP_HEAD[show]}</th><th scope="col" className="r">Flags</th><th scope="col" className="r">High</th><th scope="col" className="r">Overdue</th></tr></thead>
        <tbody>
          {groups.map((g) => (
            <tr key={g.name}>
              <th scope="row">
                {groupName[show]?.(g.name) ?? (GROUP_HEAD[show] === "Area" ? nameOf(g.name) : g.name)}
                {kinds && <div className="fw-small fw-muted">{g.problems.join("; ")}</div>}
                {g.flagIds.length > 0 && (
                  <div className="open fw-small">Open {g.flagIds.slice(0, 3).map((id) => <Link key={id} to={`/flags/${id}`} aria-label={`Flag ${id}`}>#{id}</Link>)}</div>
                )}
              </th>
              <td className="r">{g.flags}</td>
              <td className="r">{g.high}</td>
              <td className="r">{g.overdue ?? 0}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Questions({ questions, disabled, pick }) {
  const named = useNamed();
  return (
    <ul className="fw-ask-ready">
      {questions.map((s) => (
        <li key={s.id}><button type="button" disabled={disabled} onClick={() => pick(s)}><span>{named(s.text)}</span><Icon name="go" /></button></li>
      ))}
    </ul>
  );
}

function Answer({ a, next }) {
  const named = useNamed();
  const [all, setAll] = useState(false);
  const rows = a.flags.length + a.groups.length;
  const first = all ? rows : Math.min(a.first ?? rows, rows);
  const body = useRef(null);
  const showAll = () => { setAll(true); body.current?.focus(); }; // the button goes away with the click
  return (
    <>
      {a.hidden.length > 0 && a.show !== "NOTHING" && (
        <Notice tone="warn" title="Some words were not used">
          {a.hidden.join(", ")}: this may be a name or a code we do not know, so the AI did not get it and the answer is not limited to it. Use a worker code, area or flag number.
        </Notice>
      )}
      <p className="text">{named(a.text)}</p>
      {a.understood.length > 0 && <p className="fw-small fw-muted">Looked up: {named(a.understood.join(" · "))}</p>}
      {rows > 0 && (
        <div ref={body} className="rows" tabIndex={-1}>
          {a.flags.length > 0 && <Flags flags={a.flags.slice(0, first)} />}
          {a.groups.length > 0 && <Groups show={a.show} groups={a.groups.slice(0, first)} />}
        </div>
      )}
      {a.total > first && rows > 0 && <p className="fw-small fw-muted">Showing {first} of {a.total}.</p>}
      {rows > first && <div><Button size="small" label={`Show ${rows - first} more`} onClick={showAll} /></div>}
      <p className="fw-ask-sent">
        {a.sentToAi == null ? "No AI was used for this answer." : <>The AI read only this, and the names of our rules: <q>{a.sentToAi}</q></>}
      </p>
      {next}
    </>
  );
}

function AskPanel({ info, refresh, talk, setTalk, onClose }) {
  const [question, setQuestion] = useState("");
  const input = useRef(null);
  const last = useRef(null);
  const ready = useRef(null);
  const title = useRef(null);
  const ask = useAnswer();
  const named = useNamed();
  const { typed } = info;

  useEffect(() => { input.current?.focus(); refresh(); }, []); // the ready-made questions follow the flags, so they are read again each time
  useEffect(() => {
    last.current?.scrollIntoView?.({ block: "start" });
    // The picked question's button goes away with the click, and the focus with it.
    if (document.activeElement === document.body) (ready.current?.querySelector("summary") || title.current)?.focus();
  }, [talk]);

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
    if (typed && ready.current?.open) {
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
        <span className="mark"><Icon name="ask" /></span>
        <div className="name">
          <h2 id="fw-ask-title" ref={title} tabIndex={-1}>Ask FieldWatch</h2>
          {talk.length === 0 && <p>Answers from the flags in your areas</p>}
        </div>
        <div className="fw-btn-row">
          {talk.length > 0 && <Button size="small" variation="link" label="New topic" disabled={ask.isPending} onClick={() => { setTalk([]); input.current?.focus(); }} />}
          <button type="button" className="close" aria-label="Close" title="Close" onClick={onClose}><Icon name="close" /></button>
        </div>
      </header>
      <div className="fw-ask-talk" aria-live="polite">
        {talk.length === 0 && (
          <div className="start">
            <h3 id="fw-ask-start">What would you like to know?</h3>
            <p>{typed ? "Pick a question, or type your own below." : "Typed questions are switched off. These questions work without AI."}</p>
            <Questions questions={info.Questions} disabled={ask.isPending} pick={pick} />
            {typed && <p className="private"><Icon name="shield" /><span>The AI reads only your question and the names of our rules. It never sees flags or answers.</span></p>}
          </div>
        )}
        {talk.map((t, i) => (
          <article key={t.key} ref={i === talk.length - 1 ? last : null} aria-label={named(t.text)}>
            <p className="you"><span className="fw-sr">You asked: </span>{named(t.text)}</p>
            {t.answer ? <Answer a={t.answer} next={i === talk.length - 1 && t.answer.next?.length > 0 && <div className="next"><h3>Ask next</h3><Questions questions={t.answer.next} disabled={ask.isPending} pick={pick} /></div>} />
              : t.error ? <Notice tone="error">{t.error}</Notice> : <p className="wait"><span className="dots" aria-hidden="true"><i /><i /><i /></span>Looking it up…</p>}
          </article>
        ))}
      </div>
      <footer>
        {/* They start in the panel itself. Once a talk has started they are folded here, so the answer has room. */}
        {talk.length > 0 && (
          <details ref={ready}>
            <summary>Ready-made questions</summary>
            <Questions questions={info.Questions} disabled={ask.isPending} pick={pick} />
          </details>
        )}
        {typed && (
          <form onSubmit={submit}>
            <label htmlFor="fw-ask-q" className="fw-sr">Your question</label>
            <div className="row">
              <input id="fw-ask-q" ref={input} placeholder="Ask about flags, workers or areas" maxLength={300} autoComplete="off" value={question} aria-describedby="fw-ask-hint"
                onChange={(e) => setQuestion(e.target.value)} />
              <button type="submit" aria-label="Ask" title="Ask" disabled={!question.trim() || ask.isPending}><Icon name="send" /></button>
            </div>
            <p id="fw-ask-hint" className="fw-small fw-muted">Please leave out people&apos;s names. A flag is a reason to look, not proof.</p>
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
        <Icon name="ask" />
        <span aria-hidden="true">Ask</span>
      </button>
    ),
    panel: open ? <AskPanel info={info} refresh={refetch} talk={talk} setTalk={setTalk} onClose={close} /> : null,
  };
}
