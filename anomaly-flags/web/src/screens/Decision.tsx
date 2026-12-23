// The one place a flag is moved on. It offers only the moves the engine allows now, keeps what was typed when a save fails, and
// says so when the flag was changed elsewhere while the form was open.
import { useState, type FormEvent } from "react";
import { ApiError, api } from "../api/client";
import type { FlagDetail, Status } from "../api/types";
import { errorText, useAction } from "../components/ui";
import { ACTION, NOTE_MIN, STATUS } from "../labels";
import { useLive } from "../live";

const STEPS: { from: Status; text: string }[] = [
  { from: "OPEN", text: "Review" },
  { from: "IN_REVIEW", text: "Confirm it is real" },
  { from: "VALIDATED", text: "Act on it" },
  { from: "ACTION_TAKEN", text: "Close" },
];
const ORDER: Status[] = ["OPEN", "IN_REVIEW", "VALIDATED", "ACTION_TAKEN", "CLOSED"];
const HINT: Partial<Record<Status, string>> = {
  OPEN: "Your manager will see that this flag is in review.",
  IN_REVIEW: "Speak to the worker first. Confirming asks for a short note.",
  VALIDATED: "Write down what you did about it.",
  ACTION_TAKEN: "Close it once nothing more is needed.",
};

function Steps({ status }: { status: Status }) {
  const pos = ORDER.indexOf(status);
  if (pos < 0) return <p className="endstate">{STATUS[status].text}</p>;
  return (
    <ol className="progress">
      {STEPS.map((s, i) => (
        <li
          key={s.from}
          className={i < pos ? "done" : i === pos ? "now" : ""}
          aria-current={i === pos ? "step" : undefined}
        >
          <i aria-hidden="true" />
          {s.text}
          {i < pos && <span className="sr"> (done)</span>}
        </li>
      ))}
    </ol>
  );
}

export function Decision({
  detail,
  onChange,
  reload,
  onNext,
}: {
  detail: FlagDetail;
  onChange: (d: FlagDetail) => void;
  reload: () => Promise<void>;
  onNext: (() => void) | null;
}) {
  const { refresh, offline } = useLive();
  const action = useAction();
  const [form, setForm] = useState<{ to: string; from: Status } | null>(null);
  const [note, setNote] = useState("");
  const [reason, setReason] = useState("");
  const status = detail.flag.status;
  const next = detail.next_statuses;
  const primary = next.find((s) => s !== "DISMISSED");
  const changed = form !== null && form.from !== status;

  const dismissing = form?.to === "DISMISSED";
  const need = dismissing ? (reason === "OTHER" ? 5 : 0) : form ? (NOTE_MIN[form.to] ?? 0) : 0;
  const ready = form !== null && !changed && note.trim().length >= need && (!dismissing || reason !== "");

  const move = (to: string, text: string, code?: string) =>
    void action.run(async () => {
      try {
        onChange(await api.transition(detail.flag.id, to, text, code));
      } catch (e) {
        // A refusal can mean the flag moved on elsewhere: fetch what it is now, keeping what was typed.
        if (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 401) await reload();
        throw e;
      }
      setForm(null);
      setNote("");
      setReason("");
      await refresh();
    });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (ready && form && !offline && !action.busy)
      move(form.to, note.trim(), form.to === "DISMISSED" ? reason : undefined);
  };
  const open = (to: string) => {
    action.setError(null);
    setForm({ to, from: status });
  };
  const close = () => {
    setForm(null);
    setNote("");
    setReason("");
    action.setError(null);
  };
  const lost = action.error instanceof ApiError && (action.error.status === 0 || action.error.status >= 500);

  const problem = changed ? (
    <div className="note" role="alert">
      <b>This flag changed while it was open.</b> It is now {STATUS[status].text.toLowerCase()}, so your step was not
      saved. Your note is kept.
      <button
        type="button"
        className="s"
        onClick={() => {
          action.setError(null);
          setForm(form && next.includes(form.to as Status) ? { ...form, from: status } : null);
        }}
      >
        Show the latest
      </button>
    </div>
  ) : action.error ? (
    <div className="note err" role="alert">
      <b>Not saved.</b> {errorText(action.error)}
      {lost && form ? " What you typed is still here, so try again." : ""}
    </div>
  ) : null;

  return (
    <section className="c pad decision" aria-label="Your decision">
      <h2>{next.length ? "Your decision" : "Where it stands"}</h2>
      <Steps status={status} />
      {problem}
      {next.length === 0 ? (
        <>
          <p className="muted small">
            {status === "CLOSED" || status === "DISMISSED"
              ? "This flag is finished. Its history is kept."
              : status === "SUPERSEDED"
                ? "The rule changed and this flag no longer applies."
                : `Only the supervisor responsible (${detail.flag.supervisor_id}) can review it. You can add a comment.`}
          </p>
          {onNext && (status === "CLOSED" || status === "DISMISSED") && (
            <button className="b block" onClick={onNext}>
              Go to the next flag
            </button>
          )}
        </>
      ) : form === null ? (
        <div className="moves">
          {primary && (
            <button
              className="b"
              disabled={offline || action.busy}
              onClick={() => (primary === "IN_REVIEW" ? move(primary, "") : open(primary))}
            >
              {action.busy ? "Saving…" : (ACTION[primary]?.text ?? STATUS[primary].text)}
            </button>
          )}
          {next.includes("DISMISSED") && (
            <button className="s" disabled={offline || action.busy} onClick={() => open("DISMISSED")}>
              Dismiss<span className="wide"> with a reason</span>
            </button>
          )}
          <p className="muted small hint">
            {offline ? "Saving works again once the connection is back." : HINT[status]}
          </p>
        </div>
      ) : (
        <form className="moveform" onSubmit={submit}>
          <h3>{dismissing ? "Dismiss this flag" : ACTION[form.to]?.text}</h3>
          {dismissing && (
            <label className="f">
              Why is it not a problem?
              <select className="i" value={reason} onChange={(e) => setReason(e.target.value)}>
                <option value="">Choose a reason</option>
                {Object.entries(detail.dismiss_reasons).map(([code, text]) => (
                  <option key={code} value={code}>
                    {text}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="f">
            Note {need ? `(at least ${need} characters)` : "(optional)"}
            <textarea className="i" value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} />
          </label>
          <div className="moves">
            <button className="b" disabled={!ready || offline || action.busy}>
              {action.busy ? "Saving…" : action.error ? "Save again" : "Save"}
            </button>
            <button type="button" className="s" onClick={close}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
