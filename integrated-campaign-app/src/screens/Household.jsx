import { useRef, useState } from "react";
import { ageInMonths, GIVEN, householdWork, NOT_GIVEN_REASONS, phaseOf } from "../domain.js";
import { formatAge, formatDate, Notice, plural } from "../ui.jsx";

const keyOf = (member, step) => `${member.id}|${step.task.code}|${step.cycle}|${step.dose}`;
const reasonLabel = (status) => NOT_GIVEN_REASONS.find((reason) => reason.status === status)?.label ?? "Not given";

function StepRow({ member, step, choice, choose, disabled }) {
  const { task, state } = step;
  if (state !== "due") {
    const text = {
      done: `Given ${formatDate(step.time)}`,
      waiting: `Next dose from ${formatDate(step.from)}`,
      ineligible: step.unknown?.length ? `Cannot check here: needs ${step.unknown.join(", ")}` : "Not for this age",
    }[state];
    return <div className={`step ${state}`}><h4>{task.name}</h4><p className="step-state">{text}</p></div>;
  }
  const name = keyOf(member, step);
  const pick = (value) => choose(name, { ...choice, answer: value });
  return (
    <fieldset className="step due" disabled={disabled}>
      <legend>{task.name}</legend>
      <p className="dose">{step.products.map((p) => `${p.quantity ?? 1} × ${p.name ?? p.productVariantId}`).join(", ")}
        {step.dose > 1 && ` (dose ${step.dose})`}</p>
      {step.attempt && <p className="attempt">{reasonLabel(step.attempt.status)} on {formatDate(step.attempt.time)}. Try again if possible.</p>}
      <div className="answers">
        {[["given", "Given"], ["notGiven", "Not given"]].map(([value, label]) => (
          <label key={value} className={`answer ${value}`}>
            <input type="radio" name={name} checked={choice?.answer === value} onChange={() => pick(value)} />{label}
          </label>
        ))}
      </div>
      {choice?.answer === "notGiven" && (
        <label className="reason">Reason
          <select value={choice.reason ?? ""} onChange={(e) => choose(name, { ...choice, reason: e.target.value })}>
            <option value="">Choose a reason</option>
            {NOT_GIVEN_REASONS.map((reason) => <option key={reason.status} value={reason.status}>{reason.label}</option>)}
          </select>
        </label>
      )}
    </fieldset>
  );
}

export default function Household({ api, project, household, households, tasks, now, onSaved, open, register, goHome, failed }) {
  const [choices, setChoices] = useState({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);
  const ids = useRef(new Map());

  const work = householdWork(household, tasks, now);
  const running = tasks.filter((task) => phaseOf(task, now) === "open");
  const concerned = work.members.filter((member) => member.steps.some((step) => ["due", "done", "waiting"].includes(step.state) || step.unknown?.length));
  const others = work.members.filter((member) => !concerned.includes(member));

  const choose = (key, value) => { setMessage(null); setChoices((current) => ({ ...current, [key]: value })); };
  const picked = work.members.flatMap((member) => member.steps
    .filter((step) => step.state === "due" && choices[keyOf(member, step)]?.answer)
    .map((step) => ({ member, step, choice: choices[keyOf(member, step)] })));
  const missingReason = picked.some(({ choice }) => choice.answer === "notGiven" && !choice.reason);

  async function save() {
    setBusy(true); setMessage(null);
    const saved = [];
    let problem = null;
    for (const { member, step, choice } of picked) {
      const key = keyOf(member, step);
      const status = choice.answer === "given" ? GIVEN : choice.reason;
      // Keep the ids of an unanswered request, so that sending it again cannot count the dose twice
      const idKey = `${key}|${status}`;
      if (!ids.current.has(idKey)) ids.current.set(idKey, { id: crypto.randomUUID(), resourceIds: step.products.map(() => crypto.randomUUID()) });
      try {
        saved.push({ key, idKey, memberId: member.id, record: await api.saveOutcome(project, member, step, { ...ids.current.get(idKey), status }, now) });
      } catch (reason) { problem = reason; break; }
    }
    onSaved(household.id, saved);
    saved.forEach(({ idKey }) => ids.current.delete(idKey));
    setChoices((current) => Object.fromEntries(Object.entries(current).filter(([key]) => !saved.some((s) => s.key === key))));
    setBusy(false);
    if (problem?.status === 401) return failed(problem);
    setMessage(problem
      ? { tone: "error", title: `${saved.length} of ${picked.length} saved`, text: `${problem.message} The rest is still marked below. Save again.` }
      : { tone: "success", title: `${plural(saved.length, "record")} saved` });
  }

  const next = households.find((other) => other.id !== household.id && householdWork(other, tasks, now).status === "due");
  const finished = work.due === 0 && picked.length === 0;
  return (
    <div className="narrow">
      <button type="button" className="link back" onClick={goHome}>Back to households</button>
      <h1>{household.members[0]?.name}</h1>
      <p className="muted">{[plural(household.members.length, "person", "people"), household.landmark].filter(Boolean).join(", ")}</p>
      {message && <Notice tone={message.tone} title={message.title}>{message.text}</Notice>}
      {!running.length && <Notice title="No task is open today">Delivery opens on the task dates.</Notice>}

      {running.length > 0 && concerned.map((member) => {
        const due = member.steps.filter((step) => step.state === "due");
        return (
          <section key={member.id} className="person" aria-label={member.name}>
            <div className="person-head">
              <div><h2>{member.name}</h2><p>{formatAge(ageInMonths(member.dateOfBirth, now))}</p></div>
              {due.length > 1 && <button type="button" className="button secondary small" disabled={busy} onClick={() => due.forEach((step) => choose(keyOf(member, step), { answer: "given" }))}>All given</button>}
            </div>
            {member.steps.filter((step) => step.state !== "closed").map((step) => (
              <StepRow key={step.task.code} member={member} step={step} choice={choices[keyOf(member, step)]} choose={choose} disabled={busy} />
            ))}
          </section>
        );
      })}
      {running.length > 0 && others.length > 0 && <p className="muted">Nothing to give: {others.map((member) => `${member.name} (${formatAge(ageInMonths(member.dateOfBirth, now))})`).join(", ")}</p>}

      <div className="actions">
        {picked.length > 0 && <>
          {missingReason && <p className="muted" id="need-reason">Choose a reason for each “Not given”.</p>}
          <button type="button" className="button primary" onClick={save} disabled={busy || missingReason} aria-describedby={missingReason ? "need-reason" : undefined}>
            {busy ? "Saving…" : `Save ${plural(picked.length, "record")}`}</button>
        </>}
        {finished && <>
          <p className="finished">{work.followUp ? `Visit done. ${work.followUp} to follow up later.` : "This household is finished."}</p>
          {next
            ? <button type="button" className="button primary" onClick={() => open(next.id)}>Next: {next.members[0]?.name}</button>
            : running.length > 0 && <button type="button" className="button primary" onClick={register}>Register next household</button>}
        </>}
      </div>
    </div>
  );
}
