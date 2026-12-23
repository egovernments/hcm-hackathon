import { useCallback, useEffect, useState } from "react";
import { api } from "../api/client";
import type { EditFix, Issue, Location, Microplan, PlanSummary, Rate, Total } from "../api/types";
import { Chip, ErrorNote, NotYet, Spinner, useAction } from "../components/ui";
import { codeLabel, formatNumber, plural, rateLabel } from "../labels";
import { go } from "../route";
import { NumberDrawer } from "./NumberDrawer";
import { OutsideData } from "./OutsideData";
import { BuildingsPanel, MapCard } from "./Buildings";
import { AddPlace, RemoveSite, SitePlace, VillageActions } from "./PlanEdits";

interface PlanData {
  summary: PlanSummary;
  places: Location[];
  issues: Issue[];
  rates: Rate[];
  vehicles: string[];
}

async function loadPlan(planId: string): Promise<PlanData> {
  const [summary, places, issues, rates, mapping] = await Promise.all([
    api.plan(planId),
    api.locations(planId),
    api.issues(planId),
    api.rates(planId),
    api.mapping(planId),
  ]);
  const vehicles = mapping.fields.find((f) => f.field === "transport_mode")?.codes ?? [];
  return { summary, places, issues, rates, vehicles };
}

export function Plan({ plan, onChange }: { plan: Microplan; onChange: () => Promise<void> }) {
  const [data, setData] = useState<PlanData | null>(null);
  const [before, setBefore] = useState<Total[] | null>(null);
  const [lastChange, setLastChange] = useState<string | null>(null);
  const [version, setVersion] = useState(0); // bumps on every change, so the map reloads
  const [drawer, setDrawer] = useState<{ locationId: string; field: string } | null>(null);
  const load = useAction();
  const action = useAction();

  const runLoad = load.run; // stable; the object around it is new on every render
  const refresh = useCallback(async () => {
    const next = await runLoad(() => loadPlan(plan.id));
    if (next) setData(next);
  }, [runLoad, plan.id]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  /** Any change: remember the totals before it, so the screen can show before → after. */
  const changed = async (what: string) => {
    setBefore(data?.summary.totals ?? null);
    setLastChange(what);
    setVersion((v) => v + 1);
    await refresh();
    await onChange();
  };

  if (!data) return load.error ? <ErrorNote error={load.error} /> : <Spinner label="Loading the plan…" />;
  const { summary, places, issues, rates } = data;
  const sites = places.filter((p) => p.level === "site");
  const settlements = places.filter((p) => p.level === "settlement");
  const areas = places.filter((p) => p.level === "health_area");
  const open = issues.filter((i) => i.status === "open");
  const decided = issues.filter((i) => i.status !== "open" && i.decided_by !== "engine");
  const editable = summary.status === "issue_review";
  const filePop = settlements.reduce((s, x) => s + (typeof x.numbers.population?.final_value === "number" ? x.numbers.population.final_value : 0), 0);
  const totalPop = summary.totals.find((t) => t.field === "population")?.value ?? 0;
  const anyUserChange = places.some((p) => Object.values(p.numbers).some((n) => n.chosen === "user"));

  const decide = async (issue: Issue, decision: Decision, note?: string, edit?: EditFix) => {
    const done = await action.run(() => api.decideIssue(plan.id, issue.id, decision, note, edit));
    if (done) await changed(`${DECISION_WORD[decision]}: ${issue.message}`);
  };
  const onNumber = (locationId: string, field: string) => setDrawer({ locationId, field });

  const reopen = async () => {
    const done = await action.run(() => api.reopenPlan(plan.id));
    if (done) {
      await onChange();
      go({ page: "plan", id: plan.id, step: "columns" });
    }
  };

  return (
    <>
      <div className="row" style={{ alignItems: "flex-end", marginBottom: 20 }}>
        <div className="grow">
          <h1 className="big">{anyUserChange || decided.length ? "Plan & improve" : "Your first plan is ready."}</h1>
          <p className="lead" style={{ margin: 0 }}>
            {plural(settlements.length, "village")}, {plural(sites.length, "site")}, {plural(areas.length, "health area")}. Click any underlined number to see where it comes from.
          </p>
        </div>
        {editable && (
          <button className="q" disabled={action.busy} onClick={() => void reopen()}>
            Go back to the files
          </button>
        )}
      </div>

      {plan.status === "final" && (
        <div className="note info" style={{ marginBottom: 18 }}>
          <strong>This plan is final.</strong> To change it, reopen it on the Output page; that makes a new version.
        </div>
      )}

      {!summary.is_current && (
        <div className="note" style={{ marginBottom: 18 }}>
          <strong>The files changed since this plan was built.</strong> Numbers can be seen but not changed.{" "}
          <button className="q" onClick={() => go({ page: "plan", id: plan.id, step: "places" })}>
            Build it again
          </button>
        </div>
      )}
      <ErrorNote error={action.error ?? load.error} />

      {lastChange && before && (
        <div className="note info rise" style={{ marginBottom: 18 }}>
          <strong>{lastChange}</strong>
          <BeforeAfter before={before} after={summary.totals} />
        </div>
      )}

      <div className="tiles">
        {summary.totals.map((t) => {
          const was = before?.find((b) => b.field === t.field)?.value;
          return (
            <div key={t.field} className="c tile">
              <span className="muted">{t.label}</span>
              <span className="v">{formatNumber(t.value)}</span>
              <span className="d">
                {was !== undefined && was !== t.value ? <Delta from={was} to={t.value} /> : <span className="muted">{t.unit}</span>}
              </span>
            </div>
          );
        })}
      </div>

      <div className="cols">
        <div className="main stack">
          <h2 style={{ margin: "4px 0 0" }}>Sites</h2>
          {sites.map((site) => (
            <SiteCard
              key={site.id}
              planId={plan.id}
              site={site}
              sites={sites}
              allVillages={settlements}
              villages={settlements.filter((s) => s.served_by_id === site.id)}
              editable={editable}
              onNumber={onNumber}
              onChanged={changed}
            />
          ))}
          {editable && <AddPlace planId={plan.id} areas={areas} sites={sites} villages={settlements} onChanged={changed} />}
          <MapCard planId={plan.id} places={places} version={version} />
          <p className="small" style={{ margin: 0 }}>
            {filePop === totalPop ? (
              <strong className="up">✓ Population adds up: the villages ({formatNumber(filePop)}) = the plan total ({formatNumber(totalPop)}).</strong>
            ) : (
              <strong className="down">Villages add up to {formatNumber(filePop)}, the plan total is {formatNumber(totalPop)}.</strong>
            )}
          </p>
          <AreaTable summary={summary} />
        </div>

        <aside className="side stack">
          <h2 style={{ margin: "4px 0 0" }}>{open.length ? `${plural(open.length, "thing")} to look at` : "Nothing to look at ✓"}</h2>
          {open.map((issue) => (
            <IssueCard key={issue.id} issue={issue} sites={sites} villages={settlements} vehicles={data.vehicles} busy={action.busy || !editable} onDecide={(d, note, edit) => decide(issue, d, note, edit)} />
          ))}
          {decided.length > 0 && <Decided issues={decided} />}
          <Rates planId={plan.id} rates={rates} areas={areas} editable={editable} onChanged={changed} />
          <OutsideData planId={plan.id} editable={editable} version={version} onChanged={changed} />
          <BuildingsPanel planId={plan.id} editable={editable} version={version} onChanged={changed} />
          <NotYet title="Ask about this plan">There is no chat endpoint yet. Every change here goes through the buttons, and each one is logged.</NotYet>
        </aside>
      </div>

      <div className="row" style={{ marginTop: 32 }}>
        <button className="b" onClick={() => go({ page: "plan", id: plan.id, step: "output" })}>
          Next: final check and output
        </button>
        {open.length > 0 && <span className="muted">{plural(open.length, "suggestion")} still open. You can come back to them.</span>}
      </div>

      {drawer && (
        <NumberDrawer
          planId={plan.id}
          locationId={drawer.locationId}
          field={drawer.field}
          vehicles={data.vehicles}
          editable={editable}
          onClose={() => setDrawer(null)}
          onChanged={changed}
        />
      )}
    </>
  );
}

function Delta({ from, to }: { from: number; to: number }) {
  const diff = to - from;
  return (
    <span style={{ fontWeight: 600 }}>
      {diff > 0 ? "+" : "−"}
      {formatNumber(Math.abs(diff))} (was {formatNumber(from)})
    </span>
  );
}

function BeforeAfter({ before, after }: { before: Total[]; after: Total[] }) {
  const moved = after.filter((t) => {
    const was = before.find((b) => b.field === t.field)?.value;
    return was !== undefined && was !== t.value;
  });
  if (!moved.length) return <div className="small">No total changed.</div>;
  return (
    <div className="small" style={{ marginTop: 4 }}>
      {moved.map((t) => (
        <span key={t.field} style={{ marginRight: 18 }}>
          {t.label}: {formatNumber(before.find((b) => b.field === t.field)?.value)} → <strong>{formatNumber(t.value)}</strong>
        </span>
      ))}
    </div>
  );
}

function N({ place, field, onNumber }: { place: Location; field: string; onNumber: (id: string, field: string) => void }) {
  const n = place.numbers[field];
  if (!n) return <span className="muted">—</span>;
  return (
    <button className="n" onClick={() => onNumber(place.id, field)} title={n.chosen === "user" ? "Your change" : undefined}>
      {formatNumber(n.final_value)}
      {n.chosen === "user" && " ✎"}
    </button>
  );
}

/** "1 team", "2 teams": the word after a number of this place. */
function word(place: Location, field: string, one: string): string {
  return place.numbers[field]?.final_value === 1 ? one : `${one}s`;
}

function SiteCard({
  planId,
  site,
  sites,
  allVillages,
  villages,
  editable,
  onNumber,
  onChanged,
}: {
  planId: string;
  site: Location;
  sites: Location[];
  allVillages: Location[];
  villages: Location[];
  editable: boolean;
  onNumber: (id: string, field: string) => void;
  onChanged: (what: string) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const vehicle = site.numbers.transport_mode?.final_value;
  return (
    <div className="c" style={{ padding: "8px 20px" }}>
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="row" style={{ width: "100%", minHeight: 60, border: 0, background: "none", padding: 0, textAlign: "left" }}>
        <span style={{ width: 14, height: 14, borderRadius: 3, background: "var(--ink)" }} />
        <span className="grow">
          <strong style={{ display: "block" }}>
            {site.name} {site.is_temporary && <Chip tone="amber">Camp</Chip>} {site.added_by && <Chip tone="blue">Added by you</Chip>}
          </strong>
          <span className="muted small">
            {site.parent_name} · {plural(villages.length, "village")} · {codeLabel(String(vehicle ?? ""))}
          </span>
        </span>
        <span style={{ color: "var(--blue)", fontWeight: 600 }}>{open ? "Hide" : "Villages"}</span>
      </button>
      <div className="row small" style={{ gap: "6px 22px", paddingBottom: 12 }}>
        <span><N place={site} field="population" onNumber={onNumber} /> people</span>
        <span><N place={site} field="households" onNumber={onNumber} /> households</span>
        <span><N place={site} field="nets" onNumber={onNumber} /> nets</span>
        <span><N place={site} field="bales" onNumber={onNumber} /> bales</span>
        <span><N place={site} field="teams" onNumber={onNumber} /> {word(site, "teams", "team")} · <N place={site} field="agents" onNumber={onNumber} /> {word(site, "agents", "distributor")}</span>
        <span><N place={site} field="days" onNumber={onNumber} /> {word(site, "days", "day")}</span>
        <span><N place={site} field="trips" onNumber={onNumber} /> {word(site, "trips", "trip")} by <N place={site} field="transport_mode" onNumber={onNumber} /></span>
      </div>
      {editable ? (
        <div style={{ paddingBottom: 12 }}>
          <SitePlace planId={planId} site={site} villages={allVillages} onChanged={onChanged} />
        </div>
      ) : null}
      {open && (
        <table className="t rise" style={{ marginBottom: 12 }}>
          <thead>
            <tr>
              <th>Village</th>
              <th className="r">People</th>
              <th className="r">Households</th>
              <th className="r">Nets</th>
              <th className="r">Distance (km)</th>
              <th>HCM</th>
              {editable && <th />}
            </tr>
          </thead>
          <tbody>
            {villages.map((v) => (
              <tr key={v.id}>
                <td>
                  {v.name} {v.added_by && <Chip tone="blue">Added</Chip>} {v.moved_by && <Chip tone="blue">Moved</Chip>}
                </td>
                <td className="r"><N place={v} field="population" onNumber={onNumber} /></td>
                <td className="r"><N place={v} field="households" onNumber={onNumber} /></td>
                <td className="r"><N place={v} field="nets" onNumber={onNumber} /></td>
                <td className="r"><N place={v} field="distance_to_site_km" onNumber={onNumber} /></td>
                <td>{v.boundary_code ? <span className="muted small">{v.boundary_code}</span> : <Chip tone="amber">Not in HCM</Chip>}</td>
                {editable && (
                  <td className="r">
                    <VillageActions planId={planId} village={v} sites={sites} onChanged={onChanged} />
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {open && villages.length === 0 && (
        <div className="small rise" style={{ paddingBottom: 12 }}>
          <span className="muted">Serves no village yet. Move a village here, or add one.</span>{" "}
          {editable && site.added_by && <RemoveSite planId={planId} site={site} onChanged={onChanged} />}
        </div>
      )}
    </div>
  );
}

function AreaTable({ summary }: { summary: PlanSummary }) {
  const fields = summary.totals.map((t) => t.field);
  return (
    <div className="c scroll" style={{ marginTop: 8 }}>
      <table className="t">
        <thead>
          <tr>
            <th>Health area</th>
            {summary.totals.map((t) => (
              <th key={t.field} className="r">{t.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {summary.areas.map((a) => (
            <tr key={a.location_id}>
              <th scope="row">{a.name}</th>
              {fields.map((f) => (
                <td key={f} className="r">{formatNumber(a.values[f])}</td>
              ))}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th>Total</th>
            {summary.totals.map((t) => (
              <td key={t.field} className="r">{formatNumber(t.value)}</td>
            ))}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

type Decision = "accepted" | "edited" | "rejected";
const DECISION_WORD: Record<Decision, string> = { accepted: "Accepted", edited: "Changed and accepted", rejected: "Rejected" };

/** Plain names for the rules; anything new falls back to its code. */
const RULE_LABEL: Record<string, string> = {
  transport_suggestion: "Transport",
  boundary_unmatched: "Place not matched",
  file_rate_differs: "File uses another rate",
  calculation_failed: "Could not calculate",
  user_numbers_lost: "Your change was lost",
  duplicate_settlement: "Village twice",
  site_values_differ: "Site values differ",
  point_unusable: "Position unusable",
  population_not_positive: "No population",
  no_rows_kept: "No rows kept",
  unreadable_number: "Unreadable number",
  value_no_code: "Unknown value",
  repeated_settlements: "Repeated villages",
  same_boundary: "Same HCM boundary",
  formula_without_value: "Formula without value",
  subtotal_differs: "File total differs",
  source_gap_golden: "Last campaign differs",
  missing_from_file: "Village missing",
  area_missing_from_file: "Health area missing",
  area_gap_worldpop: "WorldPop differs",
  missed_settlement: "Buildings: missed settlement",
  village_not_in_plan: "Buildings: HCM village not in the plan",
  too_few_villages_on_map: "Too few villages on the map",
  closer_site: "Buildings: closer site",
  move_site: "Buildings: move a site",
  add_booth: "Buildings: extra camp",
  low_site_coverage: "Buildings: many too far",
  site_without_position: "Site place unknown",
  buildings_not_read: "Buildings not read",
  boundary_overlap: "Outlines overlap",
  shape_outside_plan: "Outline outside the plan",
};

/** These close when the work is done; the server refuses a decision. */
const CLOSES_BY_ITSELF: Record<string, string> = {
  boundary_unmatched: "Closes when each of its places is decided.",
  calculation_failed: "Closes when the missing value or rate is set.",
  totals_mismatch: "Closes when the mapping is fixed and the plan is built again.",
};

function IssueCard({
  issue,
  sites,
  villages,
  vehicles,
  busy,
  onDecide,
}: {
  issue: Issue;
  sites: Location[];
  villages: Location[];
  vehicles: string[];
  busy: boolean;
  onDecide: (d: Decision, note?: string, edit?: EditFix) => Promise<void>;
}) {
  const [mode, setMode] = useState<"reject" | "edit" | null>(null);
  const [note, setNote] = useState("");
  const tone = issue.severity === "blocking" ? "red" : issue.severity === "warning" ? "amber" : "blue";
  const evidence = issue.evidence as {
    current?: { vehicle?: string; trips?: number };
    proposed?: { vehicle?: string; trips?: number };
    ours?: number | null;
    baseline?: { source?: string; year?: number; value?: number };
    gap_percent?: number | null;
  };
  const fix = issue.suggested_fix as FixShape | null;
  const canEdit = fix && EDITABLE.has(fix.command);
  const needsEdit = fix?.command === "add_settlement" && (fix.population === null || fix.population === undefined);
  const selfClosing = CLOSES_BY_ITSELF[issue.rule];
  const typeWord = { suggestion: "Suggestion", problem: "Problem", source_gap: "Outside data", info: "Note" }[issue.type] ?? "Note";

  return (
    <div className="c pad rise">
      <div className="row" style={{ gap: 8, marginBottom: 8 }}>
        <Chip tone={tone}>{issue.severity === "blocking" ? `${typeWord}: must be decided` : typeWord}</Chip>
        <Chip>{RULE_LABEL[issue.rule] ?? issue.rule.replace(/_/g, " ")}</Chip>
      </div>
      <p style={{ fontSize: 18, fontWeight: 600 }}>{issue.message}</p>
      {evidence.current && evidence.proposed && (
        <div className="row small" style={{ marginBottom: 12 }}>
          <span>{codeLabel(evidence.current.vehicle)}: <strong>{plural(evidence.current.trips ?? 0, "trip")}</strong></span>
          <span>→</span>
          <span className="up">{codeLabel(evidence.proposed.vehicle)}: <strong>{plural(evidence.proposed.trips ?? 0, "trip")}</strong></span>
        </div>
      )}
      {evidence.baseline?.value !== undefined && (
        <div className="row small" style={{ marginBottom: 12 }}>
          <span>Plan: <strong>{evidence.ours === null || evidence.ours === undefined ? "not in the plan" : formatNumber(evidence.ours)}</strong></span>
          <span>·</span>
          <span>
            {evidence.baseline.source === "worldpop" ? "WorldPop" : "Last campaign"} {evidence.baseline.year}: <strong>{formatNumber(evidence.baseline.value)}</strong>
          </span>
          {evidence.gap_percent !== null && evidence.gap_percent !== undefined && <span className="down">({evidence.gap_percent > 0 ? "+" : ""}{evidence.gap_percent}%)</span>}
        </div>
      )}
      {selfClosing ? (
        <p className="muted small" style={{ margin: 0 }}>{selfClosing}</p>
      ) : mode === null ? (
        <div className="row">
          {needsEdit ? (
            <button className="b" disabled={busy} onClick={() => setMode("edit")}>
              Add it: say how many people
            </button>
          ) : (
            <button className="b" disabled={busy} onClick={() => void onDecide("accepted")}>
              {fix ? "Accept" : "Mark as handled"}
            </button>
          )}
          {canEdit && !needsEdit && (
            <button className="s" disabled={busy} onClick={() => setMode("edit")}>
              Edit
            </button>
          )}
          <button className="s" disabled={busy} onClick={() => setMode("reject")}>
            Reject
          </button>
        </div>
      ) : mode === "edit" && fix ? (
        <EditFixForm fix={fix} sites={sites} villages={villages} vehicles={vehicles} busy={busy} onCancel={() => setMode(null)} onSave={(edit, why) => onDecide("edited", why, edit)} />
      ) : (
        <div className="stack" style={{ gap: 8 }}>
          <textarea className="i" placeholder="Why? (helps the next planner)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} />
          <div className="row">
            <button className="b" disabled={busy} onClick={() => void onDecide("rejected", note)}>
              Reject
            </button>
            <button className="q" onClick={() => setMode(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

const EDITABLE = new Set(["set_override", "set_assumption", "add_settlement", "add_site", "set_position", "move_settlement"]);

interface FixShape {
  command: string;
  location_id?: string;
  latitude?: number;
  longitude?: number;
  located_in_id?: string;
  field?: string;
  key?: string;
  value?: number | string | null;
  name?: string;
  served_by_id?: string;
  health_area_id?: string;
  population?: number | null;
}

/** "Accept, but with my value": only the values this fix has. */
function EditFixForm({
  fix,
  sites,
  villages,
  vehicles,
  busy,
  onCancel,
  onSave,
}: {
  fix: FixShape;
  sites: Location[];
  villages: Location[];
  vehicles: string[];
  busy: boolean;
  onCancel: () => void;
  onSave: (edit: EditFix, note: string) => Promise<void>;
}) {
  const [value, setValue] = useState(String(fix.value ?? ""));
  const [name, setName] = useState(fix.name ?? "");
  const [people, setPeople] = useState(String(fix.population ?? ""));
  const [site, setSite] = useState(fix.served_by_id ?? "");
  const [note, setNote] = useState("");
  const [lat, setLat] = useState(fix.latitude?.toString() ?? "");
  const [lon, setLon] = useState(fix.longitude?.toString() ?? "");
  const isVehicle = fix.command === "set_override" && fix.field === "transport_mode";
  const isVillage = fix.command === "add_settlement";
  const isSite = fix.command === "add_site";
  const isPin = fix.command === "set_position";
  const isMove = fix.command === "move_settlement";
  const hasPin = fix.latitude !== undefined || isPin || isSite;
  const village = villages.find((v) => v.id === fix.location_id);
  const areaId = fix.health_area_id ?? village?.parent_id;
  const areaSites = sites.filter((s) => !areaId || s.parent_id === areaId);

  const pin = (): { latitude: number; longitude: number } | null | "bad" => {
    if (lat.trim() === "" && lon.trim() === "") return null;
    const a = Number(lat), b = Number(lon);
    return lat.trim() && lon.trim() && Number.isFinite(a) && Number.isFinite(b) ? { latitude: a, longitude: b } : "bad";
  };

  const edit = (): EditFix | null => {
    const where = pin();
    if (where === "bad") return null;
    const moved = where && (where.latitude !== fix.latitude || where.longitude !== fix.longitude) ? where : {};
    if (isVillage) {
      const n = Number(people);
      if (!name.trim() || !Number.isInteger(n) || n <= 0 || !site) return null;
      return { name: name.trim(), population: n, served_by_id: site, ...moved };
    }
    if (isSite) return name.trim() ? { name: name.trim(), ...moved } : null;
    if (isPin) return where ? where : null;
    if (isMove) return site ? { served_by_id: site } : null;
    if (isVehicle) return value ? { value } : null;
    const n = Number(value);
    return value.trim() !== "" && Number.isFinite(n) ? { value: n } : null;
  };
  const ready = edit();

  return (
    <div className="stack rise" style={{ gap: 8 }}>
      {isSite ? (
        <label className="small">Name<input className="i" value={name} onChange={(e) => setName(e.target.value)} /></label>
      ) : isPin ? (
        <p className="small" style={{ margin: 0 }}>Put it somewhere else:</p>
      ) : isMove ? (
        <label className="small">
          Served by
          <select className="i" value={site} onChange={(e) => setSite(e.target.value)}>
            {areaSites.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
        </label>
      ) : isVillage ? (
        <>
          <label className="small">Name<input className="i" value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label className="small">People<input className="i" inputMode="numeric" value={people} onChange={(e) => setPeople(e.target.value)} /></label>
          <label className="small">
            Served by
            <select className="i" value={site} onChange={(e) => setSite(e.target.value)}>
              {areaSites.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </label>
        </>
      ) : isVehicle ? (
        <label className="small">
          Vehicle
          <select className="i" value={value} onChange={(e) => setValue(e.target.value)}>
            {vehicles.map((v) => (
              <option key={v} value={v}>{codeLabel(v)}</option>
            ))}
          </select>
        </label>
      ) : (
        <label className="small">
          {fix.command === "set_assumption" ? rateLabel(fix.key ?? "") : "Your value"}
          <input className="i" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} />
        </label>
      )}
      {hasPin && (
        <div className="row" style={{ gap: 8 }}>
          <label className="grow small">Latitude<input className="i" inputMode="decimal" value={lat} onChange={(e) => setLat(e.target.value)} /></label>
          <label className="grow small">Longitude<input className="i" inputMode="decimal" value={lon} onChange={(e) => setLon(e.target.value)} /></label>
        </div>
      )}
      <input className="i" placeholder="Why? (optional)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} />
      <div className="row">
        <button className="b" disabled={busy || !ready} onClick={() => ready && void onSave(ready, note)}>
          Use my values
        </button>
        <button className="q" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

function Decided({ issues }: { issues: Issue[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="c pad small">
      <button className="q" onClick={() => setOpen(!open)}>
        {open ? "Hide" : "Show"} {plural(issues.length, "decision")}
      </button>
      {open && (
        <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
          {issues.map((i) => (
            <li key={i.id} style={{ marginBottom: 6 }}>
              <Chip tone={i.status === "accepted" ? "green" : "grey"}>{i.status}</Chip> {i.message}
              {i.decision_note && <div className="muted">“{i.decision_note}”</div>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Rates({ planId, rates, areas, editable, onChanged }: { planId: string; rates: Rate[]; areas: Location[]; editable: boolean; onChanged: (what: string) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState<{ key: string; value: string; area: string } | null>(null);
  const action = useAction();
  const planRates = rates.filter((r) => !r.location_id);
  const areaRates = rates.filter((r) => r.location_id);

  const save = async (key: string, value: number | null, area: string | null) => {
    const ok = await action.run(() => api.setRate(planId, key, value, area));
    if (ok) {
      setEdit(null);
      const where = area ? ` in ${areas.find((a) => a.id === area)?.name}` : "";
      await onChanged(value === null ? `${rateLabel(key)}${where} back to the template's value` : `${rateLabel(key)} = ${value}${where}`);
    }
  };

  return (
    <div className="c pad">
      <div className="row">
        <h3 className="grow" style={{ margin: 0 }}>Rates</h3>
        <button className="q" onClick={() => setOpen(!open)}>{open ? "Hide" : "See and change"}</button>
      </div>
      <p className="muted small" style={{ margin: "4px 0 0" }}>The numbers every calculation uses. Change one and the plan is recalculated.</p>
      {open && (
        <div className="rise" style={{ marginTop: 10 }}>
          <ErrorNote error={action.error} />
          {[...planRates, ...areaRates].map((r) => {
            const id = `${r.key}:${r.location_id ?? ""}`;
            const editing = edit && `${edit.key}:${edit.area}` === id;
            return (
              <div key={id} style={{ padding: "10px 0", borderTop: "1px solid var(--line-soft)" }}>
                <div className="row" style={{ gap: 8 }}>
                  <span className="grow">
                    {rateLabel(r.key)}
                    {r.location_name && <span className="muted"> · {r.location_name} only</span>}
                  </span>
                  <strong>{formatNumber(r.value)}</strong>
                  <span className="muted small">{r.unit}</span>
                </div>
                <div className="row small" style={{ gap: 8 }}>
                  <Chip tone={r.source === "user" ? "blue" : "grey"}>{r.source === "template" ? "From the template" : r.source === "user" ? "Your value" : r.source}</Chip>
                  {r.value !== r.default_value && <span className="muted">template: {formatNumber(r.default_value)}</span>}
                  {editable && !editing && (
                    <button className="q" onClick={() => setEdit({ key: r.key, value: String(r.value), area: r.location_id ?? "" })}>Change</button>
                  )}
                  {editable && r.source === "user" && (
                    <button className="q" disabled={action.busy} onClick={() => void save(r.key, null, r.location_id)}>Undo</button>
                  )}
                </div>
                {r.note && <div className="muted small">{r.note}</div>}
                {editing && edit && (
                  <div className="row rise" style={{ gap: 8, marginTop: 8 }}>
                    <input className="i" style={{ width: 100 }} inputMode="decimal" value={edit.value} onChange={(e) => setEdit({ ...edit, value: e.target.value })} />
                    <select className="i" style={{ width: "auto" }} value={edit.area} onChange={(e) => setEdit({ ...edit, area: e.target.value })}>
                      <option value="">Whole plan</option>
                      {areas.map((a) => (
                        <option key={a.id} value={a.id}>{a.name} only</option>
                      ))}
                    </select>
                    <button className="b" disabled={action.busy || !Number.isFinite(Number(edit.value)) || edit.value === ""} onClick={() => void save(r.key, Number(edit.value), edit.area || null)}>
                      Save
                    </button>
                    <button className="q" onClick={() => setEdit(null)}>Cancel</button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
