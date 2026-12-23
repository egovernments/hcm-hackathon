// One dialog for the moves that ask for something (all but Start review), sent as /flag/v1/_update with `workflow`
// { action, reasonCode, comments } and the context fields that change.
// Required fields mirror the engine design (section 2); the API stays the
// judge, and the fields in a MISSING_FIELD or INVALID_ENTITY answer are
// marked here. On MISMATCHED_ROW_VERSION the flag reloads and the typed
// text is kept.
//
// Before saving, each typed comment is checked (services/commentCheck): used
// before on another flag, and, where the dev server has the AI helper,
// whether it fits this flag or is too vague. A comment that looks wrong gets
// a warning and the button becomes "… anyway"; the person decides. A
// dismissal also says whether it was saved after a warning
// (workflow.commentCheck), where the API stores it (the full mock only), for
// the district summary on the scoreboard.
//
// The chosen dismiss reason shows a line about this flag, written by Claude. It
// is told the rule and counts only (services/dismissFacts), and it chooses
// nothing and never fills the note. "Other" has no such line: there the person
// can explain in the note.

import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Choices, Field, Modal, Notice, useToast } from "./ui.jsx";
import { ACTIONS, ACTION_TYPES, CONTACT, NO_PERSONAL_DETAILS, REASONS, REASON_DETAILS, THRESHOLD_REASONS } from "../utils/constants.js";
import { useCampaignToday, useMe, useTransition } from "../hooks/fieldwatch/index.js";
import { ApiError, FIELD_CODES, fieldName, isCode } from "../services/errors.js";
import { aiStatusQuery, askAi } from "../services/ai.js";
import { RECORDS_COMMENT_CHECK } from "../services/http.js";
import { dismissFacts } from "../services/dismissFacts.js";
import { VERDICT_LABELS, checkComments, remember } from "../services/commentCheck.js";

// `ctx` fields go in Flag.context (their keys stay snake_case); the others
// in workflow: reasonCode and comments. Only a dismissal has a note: the other
// steps already ask for what was found, done or changed.
export const FORMS = {
  CONFIRM: [
    { name: "finding", ctx: true, kind: "textarea", label: "What you found", required: true, hint: "Up to 500 characters. Facts only; this is not a verdict on the worker." },
    { name: "contact_made", ctx: true, kind: "select", label: "Contact made", options: CONTACT },
  ],
  RECORD_ACTION: [
    { name: "action_type", ctx: true, kind: "choices", label: "Action", required: true, options: ACTION_TYPES },
    { name: "action_due", ctx: true, kind: "date", label: "Finish by", hint: "Optional. Starts at today's campaign date." },
  ],
  CLOSE: [
    { name: "outcome", ctx: true, kind: "textarea", label: "Outcome", required: true, hint: "What changed. Up to 500 characters." },
  ],
  DISMISS: [
    { name: "reasonCode", kind: "choices", label: "Reason", required: true, options: REASONS },
    { name: "comments", kind: "textarea", label: "Note", hint: "Optional. Why this is a false alarm. Campaign managers read these when tuning thresholds." },
  ],
};

/** The values of a form, with today in a date field that nobody has touched. */
export const withToday = (form, values, today) => ({ ...values, ...Object.fromEntries(form.filter((f) => f.kind === "date").map((f) => [f.name, values[f.name] ?? today])) });

/** Claude's line about each dismiss reason for this flag: { [reasonCode]: text }. Empty while loading, or where AI is off or fails. */
function useAiReasons(flag, enabled) {
  const facts = enabled ? dismissFacts(flag) : null;
  const { data } = useQuery({
    queryKey: ["ai-dismiss", facts],
    queryFn: () => askAi("dismiss", { flag: facts }),
    enabled: !!facts,
    staleTime: Infinity,
    retry: false,
  });
  return data?.reasons || {};
}

export function TransitionDialog({ flag, action, tz, onClose }) {
  const form = FORMS[action];
  const meta = ACTIONS[action];
  const toast = useToast();
  const mutation = useTransition(flag.id);
  const qc = useQueryClient();
  const user = useMe().data?.userId ?? null;
  const ai = useQuery(aiStatusQuery).data?.enabled === true;
  const aiReasons = useAiReasons(flag, ai && action === "DISMISS");
  const today = useCampaignToday(tz, form.some((f) => f.kind === "date"));
  // A date nobody has set or cleared yet stays undefined, and shows today.
  const [typedIn, setValues] = useState(() =>
    Object.fromEntries(form.map((f) => [f.name, (f.ctx ? flag.context?.[f.name] : "") ?? (f.kind === "date" ? undefined : "")])),
  );
  const values = withToday(form, typedIn, today);
  const [errors, setErrors] = useState({});
  const [general, setGeneral] = useState(null);
  const [checking, setChecking] = useState(false);
  const [warnings, setWarnings] = useState({}); // field -> { verdict, reason }
  const [warnedFor, setWarnedFor] = useState(null); // the form values the warnings are about
  const [aiChecked, setAiChecked] = useState(false);
  const [shown, setShown] = useState([]); // every verdict warned about in this dialog
  const stillAllowed = (flag.allowedActions || []).includes(action);

  useEffect(() => {
    if (!stillAllowed) setGeneral({ tone: "warn", text: "This move is no longer possible: the flag has changed. Close this dialog and check the flag again." });
  }, [stillAllowed]);

  const set = (name, value) => {
    setValues((v) => ({ ...v, [name]: value }));
    setErrors((e) => ({ ...e, [name]: undefined }));
    setWarnings((w) => ({ ...w, [name]: undefined }));
  };

  const written = aiReasons[values.reasonCode];
  const reasonDetail = {
    text: written || REASON_DETAILS[values.reasonCode],
    ai: !!written,
    tag: Object.keys(aiReasons).length > 0, // beside "Reason", whichever one is chosen
    foot: THRESHOLD_REASONS.includes(values.reasonCode) && `This reason feeds threshold suggestions for rule ${flag.ruleId}.`,
  };

  const warned = Object.values(warnings).some(Boolean);
  const anyway = warned && warnedFor === JSON.stringify(values);

  const submit = async (e) => {
    e.preventDefault();
    const missing = {};
    for (const f of form) {
      if (f.required && !String(values[f.name] ?? "").trim()) missing[f.name] = `${f.label} is required.`;
    }
    if (Object.keys(missing).length) {
      setErrors(missing);
      return;
    }
    const typed = form
      .filter((f) => f.kind === "textarea")
      .map((f) => ({ field: f.name, text: String(values[f.name] ?? "").trim() }))
      .filter((c) => c.text);
    let notChecked = null;
    if (typed.length && !anyway) {
      setChecking(true);
      setGeneral(null);
      const useAi = (await qc.ensureQueryData(aiStatusQuery).catch(() => null))?.enabled === true;
      const result = await checkComments({ user, flag, action, comments: typed, values, ai: useAi });
      setChecking(false);
      if (Object.keys(result.warnings).length) {
        setWarnings(result.warnings);
        setShown((v) => [...new Set([...v, ...Object.values(result.warnings).map((w) => w.verdict)])]);
        setWarnedFor(JSON.stringify(values));
        setAiChecked(result.aiChecked);
        return;
      }
      notChecked = result.aiError;
    }
    const context = {};
    for (const f of form.filter((x) => x.ctx)) {
      const value = typeof values[f.name] === "string" ? values[f.name].trim() : values[f.name];
      if (value && value !== (flag.context?.[f.name] ?? "")) context[f.name] = value;
    }
    const workflow = { action };
    if (values.comments?.trim()) workflow.comments = values.comments.trim();
    if (action === "DISMISS") workflow.reasonCode = values.reasonCode;
    if (action === "DISMISS" && RECORDS_COMMENT_CHECK && shown.length) workflow.commentCheck = { warned: true, overridden: anyway, verdicts: shown };
    try {
      await mutation.mutateAsync({ flag, workflow, context: Object.keys(context).length ? context : undefined });
      remember(user, flag.id, typed.map((c) => c.text));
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
        <div role="status">
          {anyway && (
            <Notice tone="warn" title="Check your comment before saving">
              Change it, or choose “{meta.label} anyway” to save it as written.
              {aiChecked && " Claude checked it and can be wrong."}
            </Notice>
          )}
        </div>
        {ai && !anyway && form.some((f) => f.kind === "textarea") && <p className="fw-small fw-muted">Before saving, Claude checks that each comment fits this flag. You can still save if you disagree.</p>}
        {form.map((f) => {
          if (f.kind === "choices") {
            return (
              <Choices key={f.name} legend={f.label} name={f.name} options={f.options} value={values[f.name]} error={errors[f.name]} required={f.required} hint={f.hint}
                onChange={(v) => set(f.name, v)} detail={f.name === "reasonCode" ? reasonDetail : undefined}
              />
            );
          }
          return (
            <Field
              key={f.name}
              label={f.label}
              hint={f.kind === "textarea" ? [f.hint, NO_PERSONAL_DETAILS].filter(Boolean).join(" ") : f.hint}
              error={errors[f.name]}
              warning={warnings[f.name] && { title: VERDICT_LABELS[warnings[f.name].verdict], text: warnings[f.name].reason, ai: warnings[f.name].verdict !== "reused" }}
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
