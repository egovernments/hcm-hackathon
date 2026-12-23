import React, { useCallback, useEffect, useRef, useState } from "react";
import { Card } from "@egovernments/digit-ui-components";
import { api } from "../api";
import { niceDay, pct, plural, short, useFrame, useLoad, useRemembered, words } from "../screen";
import { DataTable, EmptyState, Meter, ProgrammeChip, Section } from "../components/parts";
import HexMap, { cellLines } from "../components/HexMap";
import { screenPath } from "../menu";
import { cellsByProgrammeCount, shownView } from "../logic";

const SUPERVISOR_ID = "SUP-DEMO";

const Tile = ({ name, value, sub, share, dot }) => (
  <Card className="idel-tile">
    <div className="idel-tile-name">{dot ? <span className="idel-dot" style={{ background: dot }} /> : null}{name}</div>
    <div className="idel-tile-value">{value}</div>
    <div className="idel-tile-sub">{sub}</div>
    <Meter share={share} />
  </Card>
);

const Supervisor = () => {
  const { programmes, colour, name, byIntervention } = useFrame();
  const [remembered, setView] = useRemembered("supervisorView", "combined");
  const view = shownView(remembered, name);
  const pid = view === "combined" ? null : view;
  const [cell, setCell] = useState(null);
  const told = useRef(false);

  const count = programmes.length;
  const tell = useCallback((v) => {
    const body = { supervisor_id: SUPERVISOR_ID, view: v === "combined" ? "combined" : "single", programmes: count };
    return api("/events/view", { method: "POST", body }).catch(() => { /* counting only */ });
  }, [count]);
  // The view shown on arrival is counted once; later changes are counted by `choose`.
  useEffect(() => { if (!told.current) { told.current = true; tell(view); } }, [tell, view]);
  const choose = (v) => { if (v === view) return; setView(v); setCell(null); tell(v); };

  const { data } = useLoad(async () => {
    const q = pid ? `?programme_id=${encodeURIComponent(pid)}` : "";
    const [cov, area, tasks, workers, same, tel, requests] = await Promise.all([
      api("/coverage"), api("/area" + q), api("/tasks" + q), api("/workers"), api("/possible-same-household"), api("/telemetry"), api("/requests")]);
    return { cov, area, tasks, workers, same, tel, requests, pid };
  }, [pid], { every: 20000 });

  const seg = (
    <div className="idel-seg" role="group" aria-label="Which programmes to show">
      <button type="button" aria-pressed={!pid} onClick={() => choose("combined")}>All programmes</button>
      {programmes.map((p) => (
        <button key={p.id} type="button" aria-pressed={pid === p.id} onClick={() => choose(p.id)}>
          <span className="idel-dot" style={{ background: colour[p.id] }} />{p.name}
        </button>
      ))}
    </div>
  );
  if (!data) return <div>{seg}<p className="idel-loading" role="status">Loading…</p></div>;
  const { cov, area, tasks, workers, same, tel, requests } = data;
  const shown = data.pid;                                  // the figures on screen belong to this view until the new ones arrive

  const byCount = cellsByProgrammeCount(area.cells);
  const pickedCell = area.cells.find((c) => c.cell === cell);

  const per = {};
  for (const t of tasks) {
    const p = per[t.programme_id] = per[t.programme_id] || { total: 0, ASSIGNED: 0, DONE: 0, UNASSIGNED: 0, OPEN: 0, reasons: {} };
    p.total++; p[t.state] = (p[t.state] || 0) + 1;
    if (t.state === "UNASSIGNED" && t.reason) p.reasons[t.reason_meaning || t.reason] = (p.reasons[t.reason_meaning || t.reason] || 0) + 1;
  }
  const days = [...new Set(workers.flatMap((w) => Object.keys(w.visits_by_day)))].sort();
  const wait = tel.request_to_assignment_seconds;
  const none = !requests.some((r) => r.status === "OPEN");

  return (
    <div>
      {seg}
      {none ? <EmptyState text="No delivery requests yet, so there is nothing planned. The grid below already shows where the programmes overlap."
        to={screenPath("programme")} link="Go to the Programme desk" /> : null}
      <div className="idel-tiles">
        {cov.programmes.filter((p) => !shown || p.programme_id === shown).map((p) => (
          <Tile key={p.programme_id} name={p.name} value={pct(p.coverage)} share={p.coverage} dot={colour[p.programme_id]}
            sub={p.eligible ? `${p.delivered} of ${p.eligible} eligible delivered` : "No request yet"} />
        ))}
        {shown ? null : <Tile name="All needs met" value={pct(cov.combined.needs_met.value)} sub={cov.combined.needs_met.note} share={cov.combined.needs_met.value} />}
        {shown ? null : <Tile name="Households fully served" value={pct(cov.combined.households_fully_served.value)}
          sub={cov.combined.households_fully_served.note} share={cov.combined.households_fully_served.value} />}
      </div>
      <div className="idel-gridmap">
        <Section title="The shared grid">
          <p className="idel-muted idel-small">Each programme keeps its own boundary codes. They are lined up on one grid of cells about 350 m across, so the same ground is recognised under different codes. Counts only; no household positions are shown.</p>
          <HexMap cells={area.cells} single={!!shown} picked={cell} onPick={setCell} />
          <div className="idel-legend">
            {shown
              ? <span><span className="idel-swatch" style={{ background: "var(--seq2)" }} />{`Cells in ${name[shown]}'s area`}</span>
              : [1, 2, 3].filter((n) => n <= programmes.length).map((n) => (
                <span key={n}><span className="idel-swatch" style={{ background: `var(--seq${n})` }} />{plural(n, "programme")}</span>
              ))}
          </div>
          <div className="idel-pickedcell" aria-live="polite">
            {pickedCell
              ? cellLines(pickedCell, name).map((l, i) => <div key={i} className={i ? undefined : "idel-strong"}>{l}</div>)
              : <span className="idel-muted">Choose a cell to see which programmes cover it and under which codes.</span>}
          </div>
        </Section>
        <div>
          <Section title="Cells by programmes covering them">
            <DataTable caption="Cells grouped by how many programmes cover them"
              heads={["Covered by", { label: "Cells", num: true }, { label: "Households", num: true }, { label: "Planned", num: true }, { label: "Delivered", num: true }, { label: "Not placed", num: true }]}
              rows={Object.keys(byCount).sort().map((k) => [plural(Number(k), "programme"), byCount[k].cells, byCount[k].households, byCount[k].planned, byCount[k].delivered, byCount[k].not_placed])} />
            <p className="idel-small idel-muted" style={{ marginTop: ".6rem" }}>
              {same.length
                ? `${plural(same.length, "place")} where records from different programmes sit within about 20 m. These may be the same household and need a person to confirm; nothing is merged automatically.`
                : "No records from different programmes sit within about 20 m of each other."}
            </p>
          </Section>
          <Section title="Tasks">
            <DataTable caption="Tasks by programme" empty="No tasks yet."
              heads={["Programme", { label: "Tasks", num: true }, { label: "Planned", num: true }, { label: "Done", num: true }, { label: "Not placed", num: true }, "Why not"]}
              rows={Object.entries(per).map(([id, p]) => [<ProgrammeChip id={id} />, p.total, p.ASSIGNED, p.DONE, p.UNASSIGNED,
                Object.keys(p.reasons).length
                  ? <ul className="idel-plain">{Object.entries(p.reasons).map(([m, n]) => <li key={m}>{`${n}: ${m}`}</li>)}</ul>
                  : <span className="idel-muted">–</span>])} />
          </Section>
        </div>
      </div>
      <Section title="Workers">
        <DataTable caption="Workers and their planned visits" empty="No workers in this area."
          heads={["Worker", "Role", "Can deliver", "Travel", "Cold chain", ...days.map((d) => ({ label: niceDay(d), num: true }))]}
          rows={workers.map((w) => {
            const row = [short(w.id), words(w.role),
              <span>{w.interventions.map((i) => <span key={i} className="idel-chip">{byIntervention[i] || i}</span>)}</span>,
              `${words(w.transport)}, up to ${w.range_km} km`, w.cold_chain ? "Yes" : "No",
              ...days.map((d) => {
                const n = w.visits_by_day[d] || 0, full = n >= w.max_visits_per_day;
                return <span className={full ? "idel-strong" : undefined}>{`${n} of ${w.max_visits_per_day}${full ? " (full)" : ""}`}</span>;
              })];
            row.key = w.id;
            return row;
          })} />
        {days.length ? <p className="idel-small idel-muted" style={{ marginTop: ".5rem" }}>Visits planned out of each worker's daily limit.</p> : null}
      </Section>
      <Section title="Measures">
        <DataTable caption="Measures" heads={["Measure", { label: "Value", num: true }]} rows={[
          ["Time from request to tasks assigned", wait.count ? `${wait.average} s average over ${plural(wait.count, "request")}` : "–"],
          ["Requests that can be fully delivered", `${tel.requests.deliverable} of ${tel.requests.deliverable + tel.requests.not_fully_deliverable}`],
          ["Visits delivering more than one intervention", tel.visits.total ? `${tel.visits.more_than_one_intervention} of ${tel.visits.total} (${pct(tel.visits.share)})` : "–"],
          ["Tasks completed on the planned day", `${tel.tasks.on_planned_date} of ${tel.tasks.completed}`],
          ["Tasks moved to another worker or day by re-planning", tel.tasks.reassigned],
          ["Supervisors with several programmes who used the combined view", `${tel.combined_view.of_which_used_combined_view} of ${tel.combined_view.supervisors_with_more_than_one_programme}`],
        ]} />
      </Section>
    </div>
  );
};

export default Supervisor;
