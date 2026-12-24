// What a link opens: the form of one health area for one person. No menu, no login, nothing else of the plan.

import { useState } from "react";
import { fillApi } from "../../api/collect";
import type { FillForm } from "../../api/collectTypes";
import { ErrorNote, Spinner, useAction, useLoad } from "../../components/ui";
import { dayInWords } from "../../lib/collect";
import { AnswerTable } from "./AnswerTable";
import { FillForms } from "./FillForms";

export function FillPage({ token }: { token: string }) {
  const form = useLoad(() => fillApi.open(token), [token]);
  const [passedOn, setPassedOn] = useState(false);
  return (
    <main className="fill-page">
      {passedOn ? (
        <div className="c pad">
          <h1>Thank you</h1>
          <p>The planner knows now that this is not your area and finds somebody else. You can close this page.</p>
        </div>
      ) : form.data ? (
        <Opened token={token} form={form.data} onForm={form.setData} onNotMine={() => setPassedOn(true)} />
      ) : form.error ? (
        <div className="c pad">
          <h1>This page can&apos;t open</h1>
          <ErrorNote error={form.error} />
          <p>Please ask the person who sent you the link for a new one.</p>
          <button className="s" onClick={() => void form.reload()}>
            Try again
          </button>
        </div>
      ) : (
        <Spinner label="Opening your form…" />
      )}
    </main>
  );
}

function Opened({
  token,
  form,
  onForm,
  onNotMine,
}: {
  token: string;
  form: FillForm;
  onForm: (form: FillForm) => void;
  onNotMine: () => void;
}) {
  return (
    <>
      <p className="muted">{form.plan_name}</p>
      <h1>{form.health_area}</h1>
      <p className="lead">
        {form.person_name && <>Hello {form.person_name}. </>}
        {form.can_edit && form.deadline && <>Please send this form by {dayInWords(form.deadline)}.</>}
      </p>
      {form.can_edit ? (
        <>
          {form.is_late && (
            <p className="note spaced">The day has passed, but your answer is still welcome. Please send it soon.</p>
          )}
          {form.state === "sent_back" && (
            <div className="note spaced" role="status">
              <strong>Please look at your answers again.</strong> {form.comment}
            </div>
          )}
          <FillForms token={token} form={form} onSent={onForm} />
          <NotMyArea token={token} area={form.health_area} onDone={onNotMine} />
        </>
      ) : (
        <>
          <p className="note ok" role="status">
            <strong>{form.state === "accepted" ? "Your answer is accepted." : "Your answer is sent."}</strong> Thank
            you. You can still read it here. If something is wrong, tell the planner: they can open it for you again.
          </p>
          <div className="form-box">
            <AnswerTable
              layout={form.layout}
              villages={form.villages}
              answers={form.answers}
              warningPercent={form.warning_percent}
            />
          </div>
        </>
      )}
    </>
  );
}

function NotMyArea({ token, area, onDone }: { token: string; area: string; onDone: () => void }) {
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState("");
  const action = useAction();
  if (!asking)
    return (
      <button className="q gap-above-lg" onClick={() => setAsking(true)}>
        This is not my area
      </button>
    );
  const pass = async () => {
    const done = await action.run(async () => {
      await fillApi.notMine(token, note.trim() || null);
      return true;
    });
    if (done) onDone();
  };
  return (
    <div className="c pad gap-above-lg">
      <h3>{area} is not your area?</h3>
      <p>The planner will ask somebody else, and this link stops working.</p>
      <label className="f">
        Who should we ask? <span className="hint">You can leave this empty. A role or a place, no phone number.</span>
        <input className="i" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
      </label>
      <ErrorNote error={action.error} />
      <div className="row">
        <button className="b" disabled={action.busy} onClick={() => void pass()}>
          Tell the planner
        </button>
        <button className="q" onClick={() => setAsking(false)}>
          No, go back
        </button>
      </div>
    </div>
  );
}
