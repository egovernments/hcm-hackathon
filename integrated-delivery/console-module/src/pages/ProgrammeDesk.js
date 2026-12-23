import React, { useEffect, useState } from "react";
import { CheckBox, ErrorMessage, Tag, TextInput } from "@egovernments/digit-ui-components";
import { api } from "../api";
import { isoDay, niceDay, plural, ruleText, useFrame, useLoad, useRemembered } from "../screen";
import { ActionButton, DataTable, Pick, ProgrammeChip, Section } from "../components/parts";

const VERDICT = {
  DELIVERABLE: ["success", "Can be delivered"],
  PARTLY_DELIVERABLE: ["warning", "Partly deliverable"],
  NOT_DELIVERABLE: ["error", "Cannot be delivered"],
  NO_ELIGIBLE_HOUSEHOLDS: ["monochrome", "Nothing new to deliver"],
};

/* What was typed survives moving between screens, until it is posted or everything is cleared. */
let kept = {};
export const forgetForm = () => { kept = {}; };
const tomorrowIso = () => { const d = new Date(); d.setDate(d.getDate() + 1); return isoDay(d); };
const typed = (e) => (e && e.target ? e.target.value : e);

const ProgrammeDesk = () => {
  const frame = useFrame();
  const { programmes } = frame;
  const [actingAs, setActingAs] = useRemembered("actingAs");
  const me = programmes.find((p) => p.id === actingAs) || programmes[0];
  const { data: requests, reload } = useLoad(() => api("/requests"));

  const [start, setStart] = useState(kept.start || tomorrowIso());
  const [days, setDays] = useState(kept.days ?? "3");
  const [note, setNote] = useState(kept.note || "");
  const [unticked, setUnticked] = useState({});
  const [problem, setProblem] = useState("");
  useEffect(() => { kept = { start, days, note }; }, [start, days, note]);
  useEffect(() => { if (me && me.id !== actingAs) setActingAs(me.id); }, [me, actingAs, setActingAs]);
  // After "Clear all requests" the form goes back to its starting values.
  useEffect(() => {
    if (!frame.refreshTick || Object.keys(kept).length) return;
    setStart(tomorrowIso()); setDays("3"); setNote("");
  }, [frame.refreshTick]);

  if (!me) return <p className="idel-muted">No programmes in this area.</p>;
  const codes = Object.keys(me.boundaries);
  const chosen = codes.filter((c) => !unticked[`${me.id}|${c}`]);

  const post = async () => {
    const n = Number(days);
    const first = String(start || "").slice(0, 10);
    const found = !first ? "Choose the first day." : !(Number.isInteger(n) && n >= 1 && n <= 31) ? "Days must be between 1 and 31."
      : !chosen.length ? "Choose at least one area." : "";
    setProblem(found);
    if (found) return;
    const made = await api("/requests", { method: "POST", programme: me.id,
      body: { programme_id: me.id, start_date: first, days: n, boundary_codes: chosen, note } });
    const f = made.feasibility;
    frame.toast(f.tasks
      ? `Request posted. ${f.placed} of ${plural(f.tasks, "task")} placed${f.not_placed ? `; ${f.not_placed} could not be placed, see the reasons in the table` : ""}.`
      : "Request posted, but it adds nothing new: these households are already covered by another request.");
    setStart(tomorrowIso()); setDays("3"); setNote("");
    await reload();
  };

  const rows = (requests || []).map((r) => {
    const f = r.feasibility;
    const mine = r.programme_id === me.id;
    const [type, label] = VERDICT[f.verdict] || ["monochrome", f.verdict];
    const row = [
      <div><ProgrammeChip id={r.programme_id} />{r.note ? <div className="idel-small idel-muted">{r.note}</div> : null}</div>,
      `${niceDay(r.start_date)}, ${plural(r.days, "day")}`,
      r.status === "OPEN" ? <Tag type={type} label={label} stroke={true} /> : <Tag type="monochrome" label="Cancelled" stroke={true} />,
      `${f.placed} of ${f.tasks}`,
      f.reasons.length
        ? <ul className="idel-plain">{f.reasons.map((x, i) => <li key={i}>{`${plural(x.tasks, "task")}: ${x.meaning}`}</li>)}</ul>
        : <span className="idel-muted">–</span>,
      mine && r.status === "OPEN"
        ? <ActionButton variation="secondary" size="small" label="Cancel" confirm="Press again to cancel" working="Cancelling…"
            onAct={async () => {
              await api(`/requests/${encodeURIComponent(r.id)}`, { method: "PUT", programme: me.id, body: { status: "CANCELLED" } });
              frame.toast("Request cancelled. Its visits that were not yet done have been removed.");
              await reload();
            }} />
        : <span className="idel-muted idel-small">{mine ? "" : "Another programme's"}</span>,
    ];
    row.key = r.id;
    return row;
  });

  return (
    <div>
      <p className="idel-muted">Each programme posts its own delivery requests. Everyone can see every request and whether it can be delivered; only the owner can change it.</p>
      <div className="idel-grid2">
        <div>
          <Section title="New request">
            <form noValidate onSubmit={(e) => e.preventDefault()}>
              <Pick label="Acting as" value={me.id} onChange={setActingAs} options={programmes.map((p) => ({ code: p.id, name: p.name }))} />
              <div className="idel-row">
                <label className="idel-field">
                  <span className="idel-label">First day</span>
                  <TextInput type="date" name="start" ariaLabel="First day" min={isoDay(new Date())} value={start} onChange={(e) => setStart(typed(e))} />
                </label>
                <label className="idel-field">
                  <span className="idel-label">Number of days</span>
                  <TextInput type="number" name="days" ariaLabel="Number of days" min={1} max={31} value={days} onChange={(e) => setDays(typed(e))} />
                </label>
              </div>
              <fieldset className="idel-areas">
                <legend>{`Areas, in this programme's own boundary codes (${me.hierarchy_type})`}</legend>
                {codes.map((c) => (
                  <CheckBox key={`${me.id}|${c}`} name={`area-${c}`} label={`${c} · ${plural(me.boundaries[c], "cell")}`} checked={!unticked[`${me.id}|${c}`]}
                    onChange={() => setUnticked((u) => ({ ...u, [`${me.id}|${c}`]: !u[`${me.id}|${c}`] }))} />
                ))}
              </fieldset>
              <label className="idel-field">
                <span className="idel-label">Note (optional)</span>
                <TextInput type="text" name="note" ariaLabel="Note (optional)" maxlength={120} value={note} onChange={(e) => setNote(typed(e))} />
              </label>
              <div role="alert">{problem ? <ErrorMessage message={problem} showIcon={true} /> : null}</div>
              <div className="idel-submit"><ActionButton label="Post delivery request" working="Posting…" onAct={post} /></div>
            </form>
          </Section>
          <Section title="Who is eligible">
            <p className="idel-small idel-muted">{me.name}</p>
            <ul className="idel-plain">{(me.rules || []).map((r, i) => <li key={i}>{ruleText(r)}</li>)}</ul>
            <p className="idel-small idel-muted" style={{ marginTop: ".5rem" }}>
              {me.beneficiary_type === "HOUSEHOLD" ? "Delivered once per household" : "Delivered to each eligible person"}
              {me.needs_cold_chain ? ". Must be kept cold, so only workers with cold chain can deliver it." : "."}
            </p>
          </Section>
        </div>
        <Section title="All requests">
          {requests
            ? <DataTable heads={["Programme", { label: "Window", nowrap: true }, "Answer", { label: "Tasks placed", num: true }, "Why not", ""]} rows={rows}
                empty="No requests yet. Post one for each programme to see them planned together." caption="All delivery requests" />
            : <p className="idel-loading" role="status">Loading…</p>}
        </Section>
      </div>
    </div>
  );
};

export default ProgrammeDesk;
