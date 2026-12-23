// One dialog for the moves that ask for something (all but Start review), sent as /flag/v1/_update with `workflow`
// { action, reasonCode, comments } and the context fields that change.
// Required fields mirror the engine design (section 2); the API stays the
// judge, and the fields in a MISSING_FIELD or INVALID_ENTITY answer are
// marked here. On MISMATCHED_ROW_VERSION the flag reloads and the typed
// text is kept.
//
// Before saving, each typed comment is checked (CommentCheck.jsx): used
// before on another flag, and, where the dev server has the AI helper,
// whether it fits this flag or is too vague. A comment that looks wrong gets
// a warning and the button becomes "… anyway"; the person decides. A
// dismissal also says whether it was saved after a warning
// (workflow.commentCheck), where the API stores it (the full mock only), for
// the district summary on the scoreboard.
//
// For a dismissal Claude writes up to three reasons for this flag, below the base
// reasons, and a line about the chosen one. It is told the rule and counts only
// (services/dismissFacts), and it chooses nothing and never fills the note box.
// The engine knows seven fixed reasons, so each of Claude's is filed under one of
// them and its words are saved in front of the note. Without Claude all seven show.

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button, Choices, Field, Modal, Notice, useToast } from "./ui.jsx";
import { ACTIONS, ACTION_TYPES, CONTACT, BASE_REASONS, NO_PERSONAL_DETAILS, REASONS, REASON_DETAILS, THRESHOLD_REASONS } from "../utils/constants.js";
import { useCampaignToday, useTransition } from "../hooks/fieldwatch/index.js";
import { ApiError, FIELD_CODES, fieldName, isCode } from "../services/errors.js";
import { aiAnswers, aiStatusQuery, askAi } from "../services/ai.js";
import { RECORDS_COMMENT_CHECK } from "../services/http.js";
import { dismissFacts } from "../services/dismissFacts.js";
import { CommentCheckNotice, useCommentCheck } from "./CommentCheck.jsx";

// `ctx` fields go in Flag.context (their keys stay snake_case); the others
// in workflow: reasonCode and comments. Only a dismissal has a note: the other
// steps already ask for what was found, done or changed.
// The engine refuses to validate a flag without a finding, or to close one
// without an outcome. Both are optional here, so an empty one is saved as NO_DETAILS.
export const NO_DETAILS = "No details added.";
export const ENGINE_NEEDS = { CONFIRM: "finding", CLOSE: "outcome" };
export const FORMS = {
  CONFIRM: [
    { name: "finding", ctx: true, kind: "textarea", label: "What you found", hint: "Optional. Up to 500 characters. Facts only; this is not a verdict on the worker." },
    { name: "contact_made", ctx: true, kind: "select", label: "Contact made", options: CONTACT },
  ],
  RECORD_ACTION: [
    { name: "action_type", ctx: true, kind: "choices", label: "Action", required: true, options: ACTION_TYPES },
    { name: "action_due", ctx: true, kind: "date", label: "Finish by", hint: "Optional. Starts at today's campaign date." },
  ],
  CLOSE: [
    { name: "outcome", ctx: true, kind: "textarea", label: "Outcome", hint: "Optional. What changed. Up to 500 characters." },
  ],
  DISMISS: [
    { name: "reasonCode", kind: "choices", label: "Reason", required: true, options: REASONS },
    { name: "comments", kind: "textarea", label: "Note", hint: "Optional. Why this is a false alarm. Campaign managers read these when tuning thresholds." },
  ],
};

/** The values of a form, with today in a date field that nobody has touched. */
export const withToday = (form, values, today) => ({ ...values, ...Object.fromEntries(form.filter((f) => f.kind === "date").map((f) => [f.name, values[f.name] ?? today])) });

const NOTE_LENGTH = 500; // the engine's limit

/** What Claude wrote for this flag: { suggestions: [{ label, code, why }], reasons: { [reasonCode]: text }, loading }. Empty where AI is off or fails. */
function useAiReasons(flag, enabled) {
  const facts = enabled ? dismissFacts(flag) : null;
  const { data, isLoading } = useQuery({
    queryKey: ["ai-dismiss", facts],
    queryFn: () => askAi("dismiss", { flag: facts }),
    enabled: !!facts,
    staleTime: Infinity,
    retry: false,
  });
  return { suggestions: data?.suggestions || [], reasons: data?.reasons || {}, loading: isLoading };
}

export function TransitionDialog({ flag, action, tz, onClose }) {
  const form = FORMS[action];
  const meta = ACTIONS[action];
  const toast = useToast();
  const mutation = useTransition(flag.id);
  const ai = aiAnswers(useQuery(aiStatusQuery).data, "dismiss");
  const { suggestions, reasons: aiReasons, loading } = useAiReasons(flag, ai && action === "DISMISS");
  const today = useCampaignToday(tz, form.some((f) => f.kind === "date"));
  // A date nobody has set or cleared yet stays undefined, and shows today.
  const [typedIn, setValues] = useState(() =>
    Object.fromEntries(form.map((f) => [f.name, (f.ctx ? flag.context?.[f.name] : "") ?? (f.kind === "date" ? undefined : "")])),
  );
  const values = withToday(form, typedIn, today);
  // One of Claude's reasons is chosen as "ai-0", and stands for the engine's reason it is filed under.
  const written = suggestions.find((_, i) => values.reasonCode === `ai-${i}`);
  const reasonCode = written?.code ?? values.reasonCode;
  const [errors, setErrors] = useState({});
  const [general, setGeneral] = useState(null);
  const comments = useCommentCheck({ about: flag, action, form, values: { ...values, reasonCode, reasonText: written?.label } });
  const { checking, anyway, shown } = comments;
  const stillAllowed = (flag.allowedActions || []).includes(action);

  useEffect(() => {
    if (!stillAllowed) setGeneral({ tone: "warn", text: "This move is no longer possible: the flag has changed. Close this dialog and check the flag again." });
  }, [stillAllowed]);

  const set = (name, value) => {
    setValues((v) => ({ ...v, [name]: value }));
    setErrors((e) => ({ ...e, [name]: undefined }));
    comments.changed(name);
  };

  const line = written?.why || aiReasons[reasonCode];
  const reasonDetail = {
    text: line || REASON_DETAILS[reasonCode],
    ai: !!line,
    foot: [
      written && `Saved as “${REASONS[reasonCode]}”, with the words you chose in the note.`,
      THRESHOLD_REASONS.includes(reasonCode) && "This reason feeds threshold suggestions for this rule.",
    ].filter(Boolean).join(" "),
  };
  const fewer = loading || suggestions.length > 0;
  const reasons = Object.fromEntries(Object.entries(REASONS).filter(([code]) => !fewer || BASE_REASONS.includes(code) || code === values.reasonCode));
  const extraReasons = fewer ? {
    title: "Reasons for this flag",
    loading: loading && "Claude is looking for reasons that fit this flag…",
    options: Object.fromEntries(suggestions.map((s, i) => [`ai-${i}`, s.label])),
  } : undefined;

  const submit = async (e) => {
    e.preventDefault();
    const missing = {};
    for (const f of form) {
      if (f.required && !String(values[f.name] ?? "").trim()) missing[f.name] = `${f.label} is required.`;
    }
    const note = [written && `${written.label}.`, values.comments?.trim()].filter(Boolean).join(" ");
    if (note.length > NOTE_LENGTH) missing.comments = `Shorten the note by ${note.length - NOTE_LENGTH} characters: the reason you chose is saved with it.`;
    if (Object.keys(missing).length) {
      setErrors(missing);
      return;
    }
    setGeneral(null);
    const { hold, notChecked } = await comments.check();
    if (hold) return;
    const context = {};
    for (const f of form.filter((x) => x.ctx)) {
      const value = typeof values[f.name] === "string" ? values[f.name].trim() : values[f.name];
      if (value && value !== (flag.context?.[f.name] ?? "")) context[f.name] = value;
    }
    const needed = ENGINE_NEEDS[action];
    if (needed && !context[needed] && !flag.context?.[needed]?.trim()) context[needed] = NO_DETAILS;
    const workflow = { action };
    if (note) workflow.comments = note;
    if (action === "DISMISS") workflow.reasonCode = reasonCode;
    if (action === "DISMISS" && RECORDS_COMMENT_CHECK && shown.length) workflow.commentCheck = { warned: true, overridden: anyway, verdicts: shown };
    try {
      await mutation.mutateAsync({ flag, workflow, context: Object.keys(context).length ? context : undefined });
      comments.saved();
      toast(
        `${meta.label}: done. Flag #${flag.id} is updated and the step is in the audit trail.` +
          (notChecked ? ` Your comments were not checked: ${notChecked}` : ""),
        "success",
      );
      onClose();
    } catch (err) {
      if (!(err instanceof ApiError)) {
        setGeneral({ tone: "error", text: "Could not save. Check your connection and try again." });
        return;
      }
      if (isCode(err, "MISMATCHED_ROW_VERSION")) {
        setGeneral({ tone: "warn", text: "Someone else changed this flag first. It has been reloaded and your text is kept. Check the flag, then submit again." });
      } else if (isCode(err, ...FIELD_CODES)) {
        const marked = {};
        for (const f of err.fields) marked[fieldName(f)] = err.message;
        setErrors(marked);
        setGeneral({ tone: "error", text: err.message });
      } else {
        setGeneral({ tone: "error", text: err.message });
      }
    }
  };

  return (
    <Modal
      title={meta.title}
      description={meta.help}
      onClose={onClose}
      footer={
        <>
          <Button label="Cancel" onClick={onClose} />
          <Button
            variation="primary"
            type="submit"
            form="fw-transition"
            label={checking ? "Checking comments…" : mutation.isPending ? "Saving…" : anyway ? `${meta.label} anyway` : meta.label}
            disabled={checking || mutation.isPending || !stillAllowed}
          />
        </>
      }
    >
      <form id="fw-transition" onSubmit={submit} noValidate>
        {general && <Notice tone={general.tone}>{general.text}</Notice>}
        <CommentCheckNotice comments={comments} label={meta.label} form={form} />
        {form.map((f) => {
          if (f.kind === "choices") {
            return (
              <Choices key={f.name} legend={f.label} name={f.name} options={f.name === "reasonCode" ? reasons : f.options} value={values[f.name]} error={errors[f.name]} required={f.required} hint={f.hint}
                onChange={(v) => set(f.name, v)} detail={f.name === "reasonCode" ? reasonDetail : undefined} extra={f.name === "reasonCode" ? extraReasons : undefined}
              />
            );
          }
          return (
            <Field
              key={f.name}
              label={f.label}
              hint={f.kind === "textarea" ? [f.hint, NO_PERSONAL_DETAILS].filter(Boolean).join(" ") : f.hint}
              error={errors[f.name]}
              warning={comments.warningOf(f.name)}
              required={f.required}
            >
              {(props) =>
                f.kind === "textarea" ? (
                  <textarea {...props} className="fw-textarea" maxLength={500} value={values[f.name]} onChange={(e) => set(f.name, e.target.value)} />
                ) : f.kind === "select" ? (
                  <select {...props} className="fw-select" value={values[f.name]} onChange={(e) => set(f.name, e.target.value)}>
                    <option value="">Choose</option>
                    {Object.entries(f.options).map(([code, label]) => (
                      <option key={code} value={code}>{label}</option>
                    ))}
                  </select>
                ) : (
                  <input {...props} className="fw-input" type="date" value={values[f.name]} onChange={(e) => set(f.name, e.target.value)} />
                )
              }
            </Field>
          );
        })}
      </form>
    </Modal>
  );
}
