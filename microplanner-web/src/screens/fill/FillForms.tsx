import { useMemo } from "react";
import type { FillForm } from "../../api/collectTypes";
import { ErrorNote, useAction } from "../../components/ui";
import { farFromLast, type Problem } from "../../lib/answers";
import { FormArea, namesOutside } from "../../lib/healthArea";
import { plural } from "../../labels";
import { FormParts } from "./FormParts";
import { useDraft, type SaveState } from "./useDraft";

const SAVE_WORDS: Record<SaveState, string> = {
  saved: "Everything is saved.",
  waiting: "Saving soon…",
  saving: "Saving…",
  failed: "Not saved yet: no connection? We try again. Please keep this page open.",
  conflict: "This form was changed on another device or page.",
};

/** The form behind a link: it saves by itself and is sent at the end. */
export function FillForms({
  token,
  form,
  onSent,
}: {
  token: string;
  form: FillForm;
  onSent: (form: FillForm) => void;
}) {
  const { layout, villages, warning_percent: warningPercent } = form;
  const draft = useDraft(token, form);
  const { answers, state } = draft;
  const far = villages.filter((v) => farFromLast(answers.villages[v.code], v, warningPercent)).map((v) => v.name);
  const { health_area: name, outline } = form;
  const area = useMemo(() => ({ name, outline }), [name, outline]);
  return (
    <FormArea.Provider value={area}>
      <FormParts
        {...{ layout, villages, answers, warningPercent }}
        onChange={draft.change}
        message={form.message && <p className="note info spaced">{form.message}</p>}
        status={
          <>
            <span className={state === "failed" || state === "conflict" ? "problem" : "muted"}>
              {SAVE_WORDS[state]}
            </span>
            {state === "saved" && <span className="muted wide-only"> You can close this page and go on later.</span>}
            {state === "conflict" && (
              <button className="s" onClick={() => window.location.reload()}>
                Open the newest one
              </button>
            )}
          </>
        }
        send={(problems, onShow) => (
          <CheckAndSend
            {...{ problems, far, onShow, onSent }}
            outside={namesOutside(answers, villages, area)}
            area={name}
            blocked={state === "conflict"}
            onSend={draft.submit}
          />
        )}
        onPart={() => {
          void draft.save();
          window.scrollTo({ top: 0 });
        }}
      />
    </FormArea.Provider>
  );
}

function CheckAndSend({
  problems,
  far,
  outside,
  area,
  blocked,
  onShow,
  onSend,
  onSent,
}: {
  problems: Problem[];
  far: string[];
  outside: string[];
  area: string;
  blocked: boolean;
  onShow: (problem: Problem) => void;
  onSend: () => Promise<FillForm>;
  onSent: (form: FillForm) => void;
}) {
  const action = useAction();
  const send = async () => {
    const sent = await action.run(onSend);
    if (sent) onSent(sent);
  };
  if (problems.length)
    return (
      <>
        <h2>{plural(problems.length, "thing")} to do before you can send</h2>
        <div className="c pad">
          <ul className="answers">
            {problems.map((p, index) => (
              <li key={index} className="row tight divided">
                <span className="grow">
                  <strong>{p.name}</strong>: {p.text}
                </span>
                <button className="q" aria-label={`Go to ${p.name}`} onClick={() => onShow(p)}>
                  Go there
                </button>
              </li>
            ))}
          </ul>
        </div>
      </>
    );
  return (
    <div className="c pad">
      <h2>Ready to send</h2>
      {far.length > 0 && (
        <p className="note">
          Very different from the last campaign: <strong>{far.join(", ")}</strong>. If the numbers are right, you can
          send them.
        </p>
      )}
      {outside.length > 0 && (
        <p className="note">
          Outside {area} on HCM&apos;s map: <strong>{outside.join(", ")}</strong>. If the position is right, you can
          send it.
        </p>
      )}
      <p className="gap-above">After you send it, you can read the form for {area} but not change it.</p>
      <ErrorNote error={action.error} />
      <button className="b" disabled={action.busy || blocked} onClick={() => void send()}>
        {action.busy ? "Sending…" : "Send my answer"}
      </button>
    </div>
  );
}
