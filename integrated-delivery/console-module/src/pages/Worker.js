import React, { useState } from "react";
import { Tag } from "@egovernments/digit-ui-components";
import { api } from "../api";
import { isoDay, niceDay, plural, short, useFrame, useLoad, useRemembered, words } from "../screen";
import { ActionButton, EmptyState, Meter, Pick, ProgrammeChip } from "../components/parts";
import { screenPath } from "../menu";
import { pickWorkerDay, visitProgress } from "../logic";

const NOT_DONE = {
  BENEFICIARY_ABSENT: "Not at home",
  BENEFICIARY_REFUSED: "Refused",
  CLOSED_HOUSEHOLD: "House closed",
  INELIGIBLE: "Not eligible",
  BENEFICIARY_REFERRED: "Referred to facility",
  ADMINISTRATION_FAILED: "Could not be given",
};
const delivered = (t) => t.hcm_status === "DELIVERED" || t.hcm_status === "ADMINISTRATION_SUCCESS";

const TaskBlock = ({ task: t, householdLevel, record }) => {
  const frame = useFrame();
  const [saving, setSaving] = useState(false);
  let actions;
  if (t.state === "DONE") {
    actions = (
      <div className="idel-actions">
        <Tag type={delivered(t) ? "success" : "warning"} stroke={true}
          label={delivered(t) ? "✓ Delivered" : "Not delivered: " + (NOT_DONE[t.hcm_status] || words(t.hcm_status))} />
        {t.hcm_stored === true ? <Tag type="monochrome" stroke={true} label="Saved in HCM" /> : null}
        {t.hcm_stored === false ? <Tag type="monochrome" stroke={true} label="Not saved in HCM" /> : null}
      </div>
    );
  } else {
    const send = async (status, label) => {
      if (saving) return;
      setSaving(true);
      try { await record(t, status, label); } catch (err) { frame.showError(err); } finally { setSaving(false); }
    };
    actions = (
      <div className="idel-actions">
        <ActionButton label={saving ? "Saving…" : "Delivered"} working="Saving…" disabled={saving}
          onAct={() => send(householdLevel ? "DELIVERED" : "ADMINISTRATION_SUCCESS", "delivered")} />
        <select className="idel-select" aria-label={`Reason ${t.product} was not delivered`} value="" disabled={saving}
          onChange={(e) => { const v = e.target.value; if (v) send(v, "not delivered, " + NOT_DONE[v].toLowerCase()); }}>
          <option value="">Not delivered…</option>
          {Object.entries(NOT_DONE).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </div>
    );
  }
  return (
    <div className="idel-task">
      <ProgrammeChip id={t.programme_id} />
      <div className="idel-what">{`${t.product} × ${t.quantity}`}</div>
      <div className="idel-small idel-muted">{t.member_id ? "For one person in the household" : "For the household"}</div>
      {actions}
    </div>
  );
};

const Worker = () => {
  const frame = useFrame();
  const { programmes, byIntervention } = frame;
  const [worker, setWorker] = useRemembered("worker");
  const [day, setDay] = useRemembered("day");

  const { data, reload } = useLoad(async () => {
    const workers = await api("/workers");
    const { withWork, me, days, on } = pickWorkerDay(workers, worker, day, isoDay(new Date()));
    if (!me) return { workers, withWork, me, days, on, visits: [] };
    const visits = on ? (await api(`/workers/${encodeURIComponent(me.id)}/tasks?on=${on}`)).visits : [];
    return { workers, withWork, me, days, on, visits };
  }, [worker, day]);

  if (!data) return <div className="idel-phone"><p className="idel-loading" role="status">Loading…</p></div>;
  const { workers, withWork, me, days, on, visits: list } = data;
  if (!me) return <div className="idel-phone"><EmptyState text="No workers in this area." /></div>;

  const householdLevel = Object.fromEntries(programmes.map((p) => [p.id, p.beneficiary_type === "HOUSEHOLD"]));
  const record = async (task, status, label) => {
    // saving to HCM is read back, which takes a while
    await api(`/tasks/${encodeURIComponent(task.id)}/outcome`, { method: "POST", body: { status, date: on }, wait: 90000 });
    frame.toast(`Recorded: ${task.product} × ${task.quantity}, ${label}.`);
    await reload();
  };

  const { all, done, next, programmes: programmesToday } = visitProgress(list);

  return (
    <div className="idel-phone">
      <div className="idel-row">
        <Pick label="Worker" value={me.id} onChange={(v) => { setDay(null); setWorker(v); }}
          options={workers.map((w) => ({ code: w.id, name: `${short(w.id)} · ${words(w.role)}` }))} />
        {days.length ? <Pick label="Day" value={on} onChange={setDay}
          options={days.map((d) => ({ code: d, name: `${niceDay(d)} · ${plural(me.visits_by_day[d], "visit")}` }))} /> : null}
      </div>
      <p className="idel-muted idel-small">
        {`Can deliver: ${me.interventions.map((i) => byIntervention[i] || i).join(", ")}. ${words(me.transport)}, up to ${me.range_km} km${me.cold_chain ? ". Carries cold chain." : "."}`}
      </p>
      {list.length ? (
        <div className="idel-progress">
          <div>
            <span className="idel-strong">{`${done} of ${plural(all.length, "task")} recorded`}</span>
            {` · ${plural(list.length, "visit")}${programmesToday > 1 ? ` · ${programmesToday} programmes in one list` : ""}`}
          </div>
          <Meter share={all.length ? done / all.length : 0} />
          {done === all.length ? <p className="idel-small" style={{ margin: ".4rem 0 0" }}>All done for this day.</p> : null}
        </div>
      ) : (
        <EmptyState to={screenPath("programme")} link="Go to the Programme desk"
          text={withWork.length ? "No visits planned for this worker. Choose another worker, or post more requests."
            : "No visits planned yet. Visits appear here once programmes post delivery requests."} />
      )}
      {list.map((v) => {
        const finished = v.tasks.every((t) => t.state === "DONE");
        return (
          <article key={v.visit_id} className={`idel-visit${finished ? " idel-finished" : ""}${v === next ? " idel-next" : ""}`}
            aria-label={`Stop ${v.order}, household ${short(v.household_id)}`}>
            <h3>
              <span className="idel-order" aria-hidden="true">{v.order}</span>
              {`Household ${short(v.household_id)}`}
              {v === next ? <Tag type="success" stroke={true} label="Next" /> : null}
              {finished ? <Tag type="monochrome" stroke={true} label="Finished" /> : null}
            </h3>
            <div className="idel-small idel-muted">{`${plural(v.member_count, "member")} · grid cell ${v.cell}`}</div>
            {v.pick_up.length && !finished ? (
              <div className="idel-pick">
                <span className="idel-strong">Collect first: </span>
                {v.pick_up.map((p) => `${p.product} × ${p.quantity} at ${p.facility_name}`).join("; ")}
              </div>
            ) : null}
            {v.tasks.map((t) => <TaskBlock key={t.id} task={t} householdLevel={householdLevel[t.programme_id]} record={record} />)}
          </article>
        );
      })}
    </div>
  );
};

export default Worker;
