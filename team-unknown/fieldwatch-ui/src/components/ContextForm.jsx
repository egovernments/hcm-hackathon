// What the supervisor knows about a flag, saved without moving it
// (/flag/v1/_update without workflow). Only changed fields are sent;
// clearing a field sends null. Context keys stay snake_case.

import { useEffect, useRef, useState } from "react";
import { Button, Field, Notice, useToast } from "./ui.jsx";
import { ACTION_TYPES, CONTACT, FINAL_STATUSES, NO_PERSONAL_DETAILS } from "../utils/constants.js";
import { useUpdateContext } from "../hooks/fieldwatch/index.js";
import { FIELD_CODES, fieldName, isCode } from "../services/errors.js";

const KEYS = ["contact_made", "finding", "action_type", "action_due", "outcome", "linked_flag_ids"];
const fromFlag = (ctx = {}) => ({
  contact_made: ctx.contact_made ?? "",
  finding: ctx.finding ?? "",
  action_type: ctx.action_type ?? "",
  action_due: ctx.action_due ?? "",
  outcome: ctx.outcome ?? "",
  linked_flag_ids: ctx.linked_flag_ids ?? [],
});
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function ContextForm({ flag, otherFlags = [] }) {
  const toast = useToast();
  const mutation = useUpdateContext(flag.id);
  const [values, setValues] = useState(() => fromFlag(flag.context));
  const [errors, setErrors] = useState({});
  const [general, setGeneral] = useState(null);
  const dirty = useRef(false);
  const locked = FINAL_STATUSES.includes(flag.status);
  const readOnly = locked || !flag.allowedActions?.length;

  // Follow the server while the user has not typed anything.
  useEffect(() => {
    if (!dirty.current) setValues(fromFlag(flag.context));
  }, [flag.rowVersion, flag.context]);

  const set = (key, value) => {
    dirty.current = true;
    setValues((v) => ({ ...v, [key]: value }));
    setErrors((e) => ({ ...e, [key]: undefined }));
  };

  const original = fromFlag(flag.context);
  const changed = KEYS.filter((k) => !same(values[k], original[k]));

  const save = async (e) => {
    e.preventDefault();
    const context = {};
    for (const k of changed) {
      const v = values[k];
      context[k] = (Array.isArray(v) ? v.length === 0 : String(v).trim() === "") ? null : typeof v === "string" ? v.trim() : v;
    }
    try {
      await mutation.mutateAsync({ flag, context });
      dirty.current = false;
      setGeneral(null);
      toast("Notes saved to the flag.", "success");
    } catch (err) {
      if (isCode(err, "MISMATCHED_ROW_VERSION")) {
        setGeneral({ tone: "warn", text: "Someone else changed this flag first. It has been reloaded and your text is kept. Save again to apply it." });
      } else if (isCode(err, ...FIELD_CODES)) {
        setErrors(Object.fromEntries(err.fields.map((f) => [fieldName(f), err.message])));
        setGeneral({ tone: "error", text: err.message });
      } else {
        setGeneral({ tone: "error", text: err.message || "Could not save." });
      }
    }
  };

  return (
    <form onSubmit={save} noValidate>
      {locked && <Notice tone="info">This flag is {flag.status === "CLOSED" ? "closed" : "dismissed"}, so its notes are locked.</Notice>}
      {!locked && readOnly && <Notice tone="info">You can read these notes but not change them.</Notice>}
      {general && <Notice tone={general.tone}>{general.text}</Notice>}
      <fieldset disabled={readOnly} className="fw-fieldset">
        <Field label="Contact made" error={errors.contact_made}>
          {(p) => (
            <select {...p} className="fw-select" value={values.contact_made} onChange={(e) => set("contact_made", e.target.value)}>
              <option value="">Not recorded</option>
              {Object.entries(CONTACT).map(([c, l]) => <option key={c} value={c}>{l}</option>)}
            </select>
          )}
        </Field>
        <Field label="What you found" hint={`Up to 500 characters. ${NO_PERSONAL_DETAILS}`} error={errors.finding}>
          {(p) => <textarea {...p} className="fw-textarea" maxLength={500} value={values.finding} onChange={(e) => set("finding", e.target.value)} />}
        </Field>
        <div className="fw-form-row">
          <Field label="Action" error={errors.action_type}>
            {(p) => (
              <select {...p} className="fw-select" value={values.action_type} onChange={(e) => set("action_type", e.target.value)}>
                <option value="">Not recorded</option>
                {Object.entries(ACTION_TYPES).map(([c, l]) => <option key={c} value={c}>{l}</option>)}
              </select>
            )}
          </Field>
          <Field label="Finish by" error={errors.action_due}>
            {(p) => <input {...p} type="date" className="fw-input" value={values.action_due} onChange={(e) => set("action_due", e.target.value)} />}
          </Field>
        </div>
        <Field label="Outcome" hint={`What changed. Up to 500 characters. ${NO_PERSONAL_DETAILS}`} error={errors.outcome}>
          {(p) => <textarea {...p} className="fw-textarea" maxLength={500} value={values.outcome} onChange={(e) => set("outcome", e.target.value)} />}
        </Field>
        {otherFlags.length > 0 && (
          <fieldset className={`fw-field ${errors.linked_flag_ids ? "invalid" : ""}`}>
            <legend>Related flags for this worker</legend>
            <span className="hint">Link flags that are one case, so they are read together.</span>
            {errors.linked_flag_ids && <span className="error-text">{errors.linked_flag_ids}</span>}
            <div className="fw-btn-row">
              {otherFlags.map((id) => (
                <label key={id} className="fw-check">
                  <input
                    type="checkbox"
                    checked={values.linked_flag_ids.includes(id)}
                    onChange={(e) => set("linked_flag_ids", e.target.checked ? [...values.linked_flag_ids, id] : values.linked_flag_ids.filter((x) => x !== id))}
                  />
                  #{id}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        {!readOnly && (
          <div className="fw-btn-row">
            <Button type="submit" label={mutation.isPending ? "Saving…" : "Save notes"} disabled={!changed.length || mutation.isPending} />
            {changed.length > 0 && <span className="fw-small fw-muted">{changed.length} unsaved change{changed.length > 1 ? "s" : ""}</span>}
          </div>
        )}
      </fieldset>
    </form>
  );
}
