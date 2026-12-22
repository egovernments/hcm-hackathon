// One dialog for the five moves. Required fields mirror the engine design
// (section 2); the API stays the judge, and its 422 `fields` are marked here.
// On 409 the flag reloads and the typed text is kept.

import { useEffect, useState } from "react";
import { Button, Choices, Field, Modal, Notice, useToast } from "./ui.jsx";
import { ACTIONS, ACTION_TYPES, CONTACT, REASONS, THRESHOLD_REASONS } from "../utils/constants.js";
import { useTransition } from "../hooks/fieldwatch/index.js";
import { ApiError } from "../services/errors.js";

const FORMS = {
  START_REVIEW: [{ name: "note", kind: "textarea", label: "Note", hint: "Optional. What you are going to check first." }],
  CONFIRM: [
    { name: "finding", ctx: true, kind: "textarea", label: "What you found", required: true, hint: "Up to 500 characters. Facts only; this is not a verdict on the worker." },
    { name: "contact_made", ctx: true, kind: "select", label: "Contact made", options: CONTACT },
    { name: "note", kind: "textarea", label: "Note", hint: "Optional." },
  ],
  RECORD_ACTION: [
    { name: "action_type", ctx: true, kind: "choices", label: "Action", required: true, options: ACTION_TYPES },
    { name: "action_due", ctx: true, kind: "date", label: "Finish by", hint: "Optional." },
    { name: "note", kind: "textarea", label: "Note", hint: "Optional." },
  ],
  CLOSE: [
    { name: "outcome", ctx: true, kind: "textarea", label: "Outcome", required: true, hint: "What changed. Up to 500 characters." },
    { name: "note", kind: "textarea", label: "Note", hint: "Optional." },
  ],
  DISMISS: [
    { name: "reason_code", kind: "choices", label: "Reason", required: true, options: REASONS },
    { name: "note", kind: "textarea", label: "Note", required: true, hint: "Explain why this is a false alarm. Rules owners read these when tuning thresholds." },
  ],
};

const fieldKey = (apiField) => apiField.replace(/^context\./, "");

export function TransitionDialog({ flag, action, onClose }) {
  const form = FORMS[action];
  const meta = ACTIONS[action];
  const toast = useToast();
  const mutation = useTransition(flag.id);
  const [values, setValues] = useState(() =>
    Object.fromEntries(form.map((f) => [f.name, (f.ctx ? flag.context?.[f.name] : "") ?? ""])),
  );
  const [errors, setErrors] = useState({});
  const [general, setGeneral] = useState(null);
  const stillAllowed = flag.allowed_actions.includes(action);

  useEffect(() => {
    if (!stillAllowed) setGeneral({ tone: "warn", text: "This move is no longer possible: the flag has changed. Close this dialog and check the flag again." });
  }, [stillAllowed]);

  const set = (name, value) => {
    setValues((v) => ({ ...v, [name]: value }));
    setErrors((e) => ({ ...e, [name]: undefined }));
  };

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
    const context = {};
    for (const f of form.filter((x) => x.ctx)) {
      const value = typeof values[f.name] === "string" ? values[f.name].trim() : values[f.name];
      if (value && value !== (flag.context?.[f.name] ?? "")) context[f.name] = value;
    }
    const body = { action, row_version: flag.row_version };
    if (values.note?.trim()) body.note = values.note.trim();
    if (action === "DISMISS") body.reason_code = values.reason_code;
    if (Object.keys(context).length) body.context = context;
    try {
      await mutation.mutateAsync(body);
      toast(`${meta.label}: done. Flag #${flag.id} is updated and the step is in the audit trail.`, "success");
      onClose();
    } catch (err) {
      if (!(err instanceof ApiError)) {
        setGeneral({ tone: "error", text: "Could not save. Check your connection and try again." });
        return;
      }
      if (err.status === 409) {
        setGeneral({ tone: "warn", text: "Someone else changed this flag first. It has been reloaded and your text is kept. Check the flag, then submit again." });
      } else if (err.status === 422) {
        const marked = {};
        for (const f of err.fields) marked[fieldKey(f)] = err.message;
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
            label={mutation.isPending ? "Saving…" : meta.label}
            disabled={mutation.isPending || !stillAllowed}
          />
        </>
      }
    >
      <form id="fw-transition" onSubmit={submit} noValidate>
        {general && <Notice tone={general.tone}>{general.text}</Notice>}
        {action === "DISMISS" && THRESHOLD_REASONS.includes(values.reason_code) && (
          <Notice tone="info">This reason feeds threshold suggestions for rule {flag.rule.id}.</Notice>
        )}
        {form.map((f) => {
          if (f.kind === "choices") {
            return (
              <Choices key={f.name} legend={f.label} name={f.name} options={f.options} value={values[f.name]} onChange={(v) => set(f.name, v)} error={errors[f.name]} required={f.required} hint={f.hint} />
            );
          }
          return (
            <Field key={f.name} label={f.label} hint={f.hint} error={errors[f.name]} required={f.required}>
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
