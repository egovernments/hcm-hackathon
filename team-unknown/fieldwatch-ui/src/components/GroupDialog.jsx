// The fields of one step, saved for every flag left in a group. Same fields as for one flag, with two
// differences: a dismissal needs a note, and a large one needs a look at the sample first.

import { useState } from "react";
import { Button, Choices, Field, Modal, Notice } from "./ui.jsx";
import { FORMS, withToday } from "./TransitionDialog.jsx";
import { useCampaignToday } from "../hooks/fieldwatch/index.js";
import { ACTIONS, NO_PERSONAL_DETAILS, REASON_DETAILS } from "../utils/constants.js";
import { plural } from "../utils/format.js";

const NOTE_HINT = "Why these are false alarms. Campaign managers read this when they tune the limits.";

const fieldsOf = (action) => FORMS[action].map((f) => (f.name === "comments" ? { ...f, required: true, hint: NOTE_HINT } : f));

export function GroupDialog({ action, count, sampleSize, needsSample, tz, onSave, onClose }) {
  const form = fieldsOf(action);
  const today = useCampaignToday(tz, form.some((f) => f.kind === "date"));
  const [typedIn, setValues] = useState({});
  const values = withToday(form, typedIn, today);
  const [checked, setChecked] = useState(false);
  const [errors, setErrors] = useState({});
  const [failed, setFailed] = useState(null);
  const [saving, setSaving] = useState(false);
  const set = (name, value) => {
    setValues((v) => ({ ...v, [name]: value }));
    setErrors((e) => ({ ...e, [name]: undefined }));
  };

  const submit = async (e) => {
    e.preventDefault();
    const typed = Object.fromEntries(form.map((f) => [f.name, (values[f.name] ?? "").trim()]).filter(([, v]) => v));
    const missing = Object.fromEntries(form.filter((f) => f.required && !typed[f.name]).map((f) => [f.name, `${f.label} is required.`]));
    if (needsSample && !checked) missing.sample = "Look at the sample flags first, then tick this box.";
    setErrors(missing);
    if (Object.keys(missing).length) return;
    const context = Object.fromEntries(form.filter((f) => f.ctx && typed[f.name]).map((f) => [f.name, typed[f.name]]));
    setSaving(true);
    setFailed(null);
    try {
      await onSave({
        workflow: { action, reasonCode: typed.reasonCode, comments: typed.comments },
        context: Object.keys(context).length ? context : undefined,
        sampleChecked: needsSample ? checked : undefined,
      });
    } catch (err) {
      setFailed(err.message || "Could not save. Check your connection and try again.");
      setSaving(false);
    }
  };

  return (
    <Modal title={`${ACTIONS[action].label} ${plural(count, "flag")}`} description="Each flag gets this step in its own history." onClose={onClose}
      footer={<>
        <Button label="Cancel" onClick={onClose} />
        <Button variation="primary" type="submit" form="fw-group-step" disabled={saving} label={saving ? "Saving…" : `${ACTIONS[action].label} ${plural(count, "flag")}`} />
      </>}>
      <form id="fw-group-step" onSubmit={submit} noValidate>
        {failed && <Notice tone="error">{failed}</Notice>}
        {form.map((f) => (f.kind === "choices" ? (
          <Choices key={f.name} legend={f.label} name={f.name} options={f.options} value={values[f.name]} error={errors[f.name]} required={f.required} hint={f.hint}
            onChange={(v) => set(f.name, v)} detail={f.name === "reasonCode" ? { text: REASON_DETAILS[values.reasonCode] } : undefined} />
        ) : (
          <Field key={f.name} label={f.label} required={f.required} error={errors[f.name]}
            hint={f.kind === "textarea" ? [f.hint, NO_PERSONAL_DETAILS].filter(Boolean).join(" ") : f.hint}>
            {(props) => {
              const common = { ...props, value: values[f.name] ?? "", onChange: (e) => set(f.name, e.target.value) };
              if (f.kind === "textarea") return <textarea {...common} className="fw-textarea" maxLength={500} />;
              if (f.kind === "date") return <input {...common} className="fw-input" type="date" />;
              return (
                <select {...common} className="fw-select">
                  <option value="">Choose</option>
                  {Object.entries(f.options).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
                </select>
              );
            }}
          </Field>
        )))}
        {needsSample && (
          <div className={`fw-field ${errors.sample ? "invalid" : ""}`}>
            <label className="fw-choice">
              <input type="checkbox" checked={checked} aria-invalid={!!errors.sample} aria-describedby={errors.sample ? "fw-sample-err" : undefined}
                onChange={(e) => { setChecked(e.target.checked); setErrors((x) => ({ ...x, sample: undefined })); }} />
              I looked at the {sampleSize} sample flags
            </label>
            {errors.sample && <span className="error-text" id="fw-sample-err">{errors.sample}</span>}
          </div>
        )}
      </form>
    </Modal>
  );
}
