// One thing to look at: what the tool found, the facts behind it, and Accept / Edit / Reject.
// The rules about issues live in lib/issues.ts; this file only renders them.

import { useState } from "react";
import type { EditFix, Issue, Location } from "../../api/types";
import { PositionFields } from "../../components/PositionFields";
import { ReasonForm } from "../../components/ReasonForm";
import { Chip } from "../../components/ui";
import { formatPercent } from "../../lib/format";
import {
  buildEdit,
  canEdit,
  closesByItself,
  fixForm,
  fixKind,
  issueKind,
  needsPeople,
  readEvidence,
  readFix,
  ruleLabel,
  whatToDo,
  severityTone,
  type Decision,
  type Fix,
  type FixForm,
} from "../../lib/issues";
import { codeLabel, formatNumber, plural, rateLabel } from "../../labels";

export interface IssueCardProps {
  issue: Issue;
  sites: Location[];
  villages: Location[];
  vehicles: string[];
  busy: boolean;
  onDecide: (decision: Decision, note?: string, edit?: EditFix) => Promise<void>;
}

export function IssueCard({ issue, sites, villages, vehicles, busy, onDecide }: IssueCardProps) {
  const [mode, setMode] = useState<"reject" | "edit" | null>(null);
  const fix = readFix(issue);
  const evidence = readEvidence(issue);
  const selfClosing = closesByItself(issue.rule);
  const askPeople = needsPeople(fix);

  return (
    <div className="c pad rise">
      <div className="row tight spaced-small">
        <Chip tone={severityTone(issue)}>{issueKind(issue)}</Chip>
        <Chip>{ruleLabel(issue.rule)}</Chip>
      </div>
      <p className="issue-message">{issue.message}</p>
      {evidence.transport && (
        <div className="row small spaced-small">
          <span>
            {codeLabel(evidence.transport.from.vehicle)}:{" "}
            <strong>{plural(evidence.transport.from.trips, "trip")}</strong>
          </span>
          <span>→</span>
          <span className="up">
            {codeLabel(evidence.transport.to.vehicle)}: <strong>{plural(evidence.transport.to.trips, "trip")}</strong>
          </span>
        </div>
      )}
      {evidence.outside && (
        <div className="row small spaced-small">
          <span>
            Plan:{" "}
            <strong>{evidence.outside.ours === null ? "not in the plan" : formatNumber(evidence.outside.ours)}</strong>
          </span>
          <span>·</span>
          <span>
            {evidence.outside.source === "worldpop" ? "WorldPop" : "Last campaign"} {evidence.outside.year}:{" "}
            <strong>{formatNumber(evidence.outside.value)}</strong>
          </span>
          {evidence.outside.gapPercent !== null && (
            <span className="down">({formatPercent(evidence.outside.gapPercent)})</span>
          )}
        </div>
      )}

      {evidence.approximate && (
        <p className="muted small spaced-small">Only the village is known, not the exact spot of the earlier site.</p>
      )}
      {evidence.rowInFile !== undefined && (
        <p className="muted small spaced-small">
          Row {evidence.rowInFile} of the file has this village, without a population.
        </p>
      )}
      {fix?.places !== undefined && (
        <p className="muted small spaced-small">Accepting puts {plural(fix.places, "village")} where they belong.</p>
      )}
      {whatToDo(issue.rule) && <p className="muted small spaced-small">{whatToDo(issue.rule)}</p>}
      {selfClosing ? (
        <p className="muted small flush">{selfClosing}</p>
      ) : mode === "edit" && fix ? (
        <EditFixForm
          fix={fix}
          sites={sites}
          villages={villages}
          vehicles={vehicles}
          busy={busy}
          onCancel={() => setMode(null)}
          onSave={(edit, why) => onDecide("edited", why, edit)}
        />
      ) : mode === "reject" ? (
        <ReasonForm
          multiline
          optional
          placeholder="Why? (helps the next planner)"
          submitLabel="Reject"
          busy={busy}
          onSubmit={(why) => onDecide("rejected", why)}
          onCancel={() => setMode(null)}
        />
      ) : (
        <div className="row">
          {askPeople ? (
            <button className="b" disabled={busy} onClick={() => setMode("edit")}>
              Add it: say how many people
            </button>
          ) : (
            <button className="b" disabled={busy} onClick={() => void onDecide("accepted")}>
              {fix ? "Accept" : "Mark as handled"}
            </button>
          )}
          {canEdit(fix) && !askPeople && (
            <button className="s" disabled={busy} onClick={() => setMode("edit")}>
              Edit
            </button>
          )}
          <button className="s" disabled={busy} onClick={() => setMode("reject")}>
            Reject
          </button>
        </div>
      )}
    </div>
  );
}

/** "Accept, but with my values": only the fields this kind of fix has. */
function EditFixForm({
  fix,
  sites,
  villages,
  vehicles,
  busy,
  onCancel,
  onSave,
}: {
  fix: Fix;
  sites: Location[];
  villages: Location[];
  vehicles: string[];
  busy: boolean;
  onCancel: () => void;
  onSave: (edit: EditFix, note: string) => Promise<void>;
}) {
  const [form, setForm] = useState<FixForm>(() => fixForm(fix));
  const set = (key: keyof FixForm) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value });
  const kind = fixKind(fix);
  const edit = buildEdit(fix, form);
  const areaId = fix.healthAreaId ?? villages.find((v) => v.id === fix.locationId)?.parent_id;
  const areaSites = sites.filter((s) => !areaId || s.parent_id === areaId);
  const showPosition = fix.position !== undefined || kind === "position" || kind === "site";

  const siteSelect = (
    <label className="small">
      Served by
      <select className="i" value={form.site} onChange={set("site")}>
        {areaSites.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <ReasonForm
      optional
      placeholder="Why? (optional)"
      submitLabel="Use my values"
      disabled={!edit}
      busy={busy}
      onSubmit={async (why) => {
        if (edit) await onSave(edit, why);
      }}
      onCancel={onCancel}
    >
      {kind === "site" && (
        <label className="small">
          Name
          <input className="i" value={form.name} onChange={set("name")} />
        </label>
      )}
      {kind === "position" && <p className="small flush">Put it somewhere else:</p>}
      {kind === "move" && siteSelect}
      {kind === "village" && (
        <>
          <label className="small">
            Name
            <input className="i" value={form.name} onChange={set("name")} />
          </label>
          <label className="small">
            People
            <input className="i" inputMode="numeric" value={form.people} onChange={set("people")} />
          </label>
          {siteSelect}
        </>
      )}
      {kind === "vehicle" && (
        <label className="small">
          Vehicle
          <select className="i" value={form.value} onChange={set("value")}>
            {vehicles.map((v) => (
              <option key={v} value={v}>
                {codeLabel(v)}
              </option>
            ))}
          </select>
        </label>
      )}
      {kind === "number" && (
        <label className="small">
          {fix.command === "set_assumption" ? rateLabel(fix.key ?? "") : "Your value"}
          <input className="i" inputMode="decimal" value={form.value} onChange={set("value")} />
        </label>
      )}
      {showPosition && <PositionFields value={form} onChange={({ lat, lon }) => setForm({ ...form, lat, lon })} />}
    </ReasonForm>
  );
}

/** The decisions people made, folded away. */
export function DecidedList({ issues }: { issues: Issue[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="c pad small">
      <button className="q" onClick={() => setOpen(!open)}>
        {open ? "Hide" : "Show"} {plural(issues.length, "decision")}
      </button>
      {open && (
        <ul className="list">
          {issues.map((i) => (
            <li key={i.id} className="spaced-small">
              <Chip tone={i.status === "rejected" ? "grey" : "green"}>{i.status}</Chip> {i.message}
              {i.decision_note && <div className="muted">“{i.decision_note}”</div>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
