import { useRef, useState } from "react";
import { ageOf } from "../api.js";
import { phaseOf } from "../domain.js";

const newMember = () => ({ id: crypto.randomUUID(), linkId: crypto.randomUUID(), beneficiaryId: crypto.randomUUID(), name: "", gender: "", years: "", months: "" });
const GENDERS = [["FEMALE", "Female"], ["MALE", "Male"], ["OTHER", "Other"]];

function problemsOf(member, isHead) {
  const problems = {};
  const [first, ...rest] = member.name.trim().split(/\s+/);
  // The individual service refuses shorter names
  if (first.length < 2 || rest.join(" ").length === 1) problems.name = "Write each name with at least 2 letters";
  if (!member.gender) problems.gender = "Choose a gender";
  if (member.years === "" && member.months === "") problems.age = "Enter the age in years, months or both";
  else if (Number(member.months) > 11 && member.years !== "" && Number(member.years) > 0) problems.age = "Months must be 11 or less when years are given";
  else if (ageOf(member) > 130 * 12) problems.age = "Check the age";
  else if (isHead && ageOf(member) < 10 * 12) problems.age = "The head of household must be 10 years or older";
  return problems;
}

export default function Register({ api, project, tasks, now, goHome, onRegistered, failed }) {
  const [landmark, setLandmark] = useState("");
  const [members, setMembers] = useState(() => [newMember(), newMember()]);
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const form = useRef(null);
  // Same ids on every try; see api.register
  const attempt = useRef({ id: crypto.randomUUID(), saved: new Set() });

  const change = (index, patch) => setMembers((list) => list.map((member, i) => (i === index ? { ...member, ...patch } : member)));
  const problems = members.map((member, index) => problemsOf(member, index === 0));
  const landmarkProblem = landmark.trim().length === 1 && "Enter at least 2 letters, or leave it empty";
  // Once part of the household is on the server its details can no longer change here
  const locked = busy || attempt.current.saved.size > 0;

  async function save(event) {
    event.preventDefault();
    setChecked(true); setError(null);
    if (landmarkProblem || problems.some((p) => Object.keys(p).length)) {
      requestAnimationFrame(() => form.current.querySelector("[aria-invalid=true]")?.focus());
      return;
    }
    setBusy(true);
    try {
      await api.register(project, { ...attempt.current, landmark, members }, now);
    } catch (problem) {
      if (problem.status === 401) return failed(problem);
      setError(problem.message); setBusy(false);
      return;
    }
    await onRegistered(attempt.current.id);
  }

  const openTasks = tasks.filter((task) => phaseOf(task, now) === "open").map((task) => task.name);
  return (
    <form className="narrow" onSubmit={save} noValidate ref={form}>
      <button type="button" className="link back" onClick={goHome}>Back to households</button>
      <h1>Register household</h1>
      <p className="muted">Register once. It counts for every task here: {openTasks.join(", ")}.</p>

      <fieldset disabled={locked} className="plain">
        <label>Landmark or address (optional)
          <input value={landmark} onChange={(e) => setLandmark(e.target.value)} maxLength={256} aria-invalid={Boolean(checked && landmarkProblem)} aria-describedby={checked && landmarkProblem ? "landmark-problem" : undefined} />
        </label>
        {checked && landmarkProblem && <p className="field-error" id="landmark-problem">{landmarkProblem}</p>}
        {members.map((member, index) => {
          const shown = checked ? problems[index] : {};
          const id = `m${index}`;
          return (
            <fieldset key={member.id} className="person-form">
              <legend>{index === 0 ? "Head of household" : `Child or other member ${index}`}</legend>
              <label>Full name
                <input value={member.name} onChange={(e) => change(index, { name: e.target.value })} maxLength={200} aria-invalid={Boolean(shown.name)} aria-describedby={shown.name && `${id}-name`} autoComplete="off" />
              </label>
              {shown.name && <p className="field-error" id={`${id}-name`}>{shown.name}</p>}
              <div className="form-row">
                <label>Gender
                  <select value={member.gender} onChange={(e) => change(index, { gender: e.target.value })} aria-invalid={Boolean(shown.gender)} aria-describedby={shown.gender && `${id}-gender`}>
                    <option value="">Choose</option>
                    {GENDERS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </label>
                {[["years", "Age, years"], ["months", "Age, months"]].map(([key, label]) => (
                  <label key={key}>{label}
                    <input inputMode="numeric" value={member[key]} onChange={(e) => change(index, { [key]: e.target.value.replace(/\D/g, "").slice(0, 3) })} aria-invalid={Boolean(shown.age)} aria-describedby={shown.age && `${id}-age`} />
                  </label>
                ))}
              </div>
              {shown.gender && <p className="field-error" id={`${id}-gender`}>{shown.gender}</p>}
              {shown.age && <p className="field-error" id={`${id}-age`}>{shown.age}</p>}
              {index > 0 && <button type="button" className="link" onClick={() => setMembers((list) => list.filter((m) => m !== member))}>Remove this person</button>}
            </fieldset>
          );
        })}
        <button type="button" className="button secondary" onClick={() => setMembers((list) => [...list, newMember()])}>Add another person</button>
      </fieldset>

      {error && <p className="field-error" role="alert">{error} Press Save again to continue; nothing is registered twice.</p>}
      <div className="actions in-flow"><button className="button primary" disabled={busy}>{busy ? "Saving…" : "Save and go to delivery"}</button></div>
    </form>
  );
}
