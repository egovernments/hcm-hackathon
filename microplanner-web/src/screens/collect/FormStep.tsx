// Step 2 of a plan from the field: what do we ask? Start from a form of the campaign, switch questions on and
// off, add your own, and try out what the person in the field gets.

import { useMemo, useRef, useState } from "react";
import { collectApi } from "../../api/collect";
import type { Form, FormTemplates, SetForm } from "../../api/collectTypes";
import type { Microplan } from "../../api/types";
import { SaveNote } from "../../components/SaveNote";
import { Chip, ErrorNote, Spinner, useAction, useLoad } from "../../components/ui";
import { useAutosave } from "../../components/useAutosave";
import { fromForm, fromTemplate, layoutOf } from "../../lib/formDraft";
import { go } from "../../route";
import { OwnQuestions } from "./OwnQuestions";
import { QuestionChoice } from "./QuestionChoice";
import { TryForm } from "./TryForm";

export function FormStep({ plan }: { plan: Microplan }) {
  const loaded = useLoad(async () => {
    const [offered, collection] = await Promise.all([
      collectApi.formTemplates(plan.id),
      collectApi.collection(plan.id),
    ]);
    return { offered, collection };
  }, [plan.id]);
  if (!loaded.data) return loaded.error ? <ErrorNote error={loaded.error} /> : <Spinner label="Loading the form…" />;
  const { offered, collection } = loaded.data;
  const { form } = collection;
  return form?.finished_at ? (
    <FinishedForm
      plan={plan}
      form={form}
      started={collection.areas.some((a) => a.round !== null)}
      onChange={loaded.reload}
    />
  ) : (
    <EditorWithDraft key={form?.version ?? 0} plan={plan} offered={offered} form={form} onFinished={loaded.reload} />
  );
}

interface EditorProps {
  plan: Microplan;
  offered: FormTemplates;
  /** What is saved; null: nothing yet. */
  form: Form | null;
  onFinished: () => Promise<void>;
}

function EditorWithDraft(props: EditorProps) {
  const { offered, form } = props;
  const usual = offered.templates.find((t) => t.code === "standard") ?? offered.templates[0];
  const [start] = useState(() => (form ? fromForm(form) : usual && fromTemplate(usual)));
  if (!start) return <p className="note">This campaign has no form to start from.</p>;
  return <FormEditor {...props} start={start} />;
}

function FormEditor({ plan, offered, form, start, onFinished }: EditorProps & { start: SetForm }) {
  const [draft, setDraft] = useState(start);
  const isThere = useRef(form !== null); // the server has a form; until something is changed it has none
  const action = useAction();
  const layout = useMemo(() => layoutOf(draft, offered), [draft, offered]);
  const save = async (value: SetForm) => {
    await collectApi.saveForm(plan.id, value);
    isThere.current = true;
  };
  const autosave = useAutosave(draft, { saved: start, save });

  const finish = async () => {
    if (!(await autosave.flush())) return;
    const done = await action.run(async () => {
      if (!isThere.current) await save(draft);
      return collectApi.finishForm(plan.id);
    });
    if (!done) return;
    await onFinished();
    go({ page: "plan", id: plan.id, step: "answers" });
  };

  return (
    <>
      <h1>What do you want to ask?</h1>
      <p className="lead">
        One person for each health area answers these questions about their villages. We never ask for nets, bales or
        teams: the plan calculates those.
      </p>
      <div className="stack">
        <fieldset className="choices flush beside">
          <legend>Start from a form of this campaign</legend>
          {offered.templates.map((t) => (
            <label key={t.code} className={`choice ${t.code === draft.based_on ? "on" : ""}`}>
              <input
                type="radio"
                name="template"
                checked={t.code === draft.based_on}
                onChange={() => setDraft(fromTemplate(t, draft.own_questions))}
              />
              <span>
                <strong>{t.label}</strong>
                <span className="muted small block">{t.description}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <QuestionChoice offered={offered} draft={draft} onChange={setDraft} />
        <OwnQuestions
          questions={draft.own_questions}
          onChange={(own_questions) => setDraft({ ...draft, own_questions })}
        />
        <ErrorNote error={action.error ?? autosave.error} />
        <div className="row">
          <button className="b" disabled={action.busy} onClick={() => void finish()}>
            Finish the form
          </button>
          <TryForm layout={layout} />
          <SaveNote state={autosave.state} />
        </div>
        <p className="muted small">
          After you finish it the form stays as it is, so everybody answers the same questions. You can open it again as
          long as nobody has started.
        </p>
      </div>
    </>
  );
}

function FinishedForm({
  plan,
  form,
  started,
  onChange,
}: {
  plan: Microplan;
  form: Form;
  started: boolean;
  onChange: () => Promise<void>;
}) {
  const action = useAction();
  const reopen = async () => {
    const done = await action.run(() => collectApi.changeForm(plan.id));
    if (done) await onChange();
  };
  const questions = [
    { title: "About each site", list: form.layout.sites },
    { title: "About each village", list: form.layout.villages },
  ];
  return (
    <>
      <h1>The form is finished</h1>
      <p className="lead">Everybody answers the same questions. Next: who answers for each health area?</p>
      <div className="stack">
        <div className="two-lists">
          {questions
            .filter(({ list }) => list.length > 0)
            .map(({ title, list }) => (
              <div key={title} className="c pad">
                <h3>{title}</h3>
                {list.map((q) => (
                  <div key={q.key} className="row tight divided">
                    <span className="grow">{q.label}</span>
                    {q.required && <Chip tone="blue">Must be answered</Chip>}
                  </div>
                ))}
              </div>
            ))}
        </div>
        <ErrorNote error={action.error} />
        <div className="row">
          <button className="b" onClick={() => go({ page: "plan", id: plan.id, step: "answers" })}>
            Next: answers
          </button>
          <TryForm layout={form.layout} />
          <button className="s" disabled={started || action.busy} onClick={() => void reopen()}>
            Change the form
          </button>
        </div>
        {started && (
          <p className="muted small">Somebody has started to fill it in, so the form can&apos;t change any more.</p>
        )}
      </div>
    </>
  );
}
