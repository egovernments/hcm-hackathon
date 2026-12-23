import { useState } from "react";
import { api } from "../api/client";
import type { ChangeLogEntry, Issue, Location, Microplan, PlanSummary, Rate } from "../api/types";
import { Chip, ErrorNote, Spinner, useLoad } from "../components/ui";
import { FinalCheck } from "./FinalCheck";
import { HcmExport } from "./HcmExport";
import { codeLabel, fieldLabel, formatNumber, plural, when } from "../labels";
import { go } from "../route";

interface Words {
  heading: string;
  lines: string[];
}

function num(place: Location, field: string): number | null {
  const v = place.numbers[field]?.final_value;
  return typeof v === "number" ? v : null;
}

function f(value: number | null): string {
  return value === null ? "?" : value.toLocaleString("en-US");
}

/** The plan written out as sentences, only from numbers the API returned. */
export function planInWords(plan: Microplan, summary: PlanSummary, places: Location[], issues: Issue[], rates: Rate[]): { intro: string; sites: Words[]; watch: string[] } {
  const total = (field: string) => summary.totals.find((t) => t.field === field)?.value ?? null;
  const sites = places.filter((p) => p.level === "site");
  const villages = places.filter((p) => p.level === "settlement");
  const areas = places.filter((p) => p.level === "health_area");
  const days = rates.find((r) => r.key === "distribution_days" && !r.location_id)?.value ?? null;

  const intro =
    `${plan.boundary_name}: ${f(total("population"))} people in ${plural(villages.length, "village")}, served by ${plural(sites.length, "site")} ` +
    `in ${plural(areas.length, "health area")}. You need ${f(total("nets"))} nets (${f(total("bales"))} bales), ` +
    `${plural(total("teams") ?? 0, "team")} with ${plural(total("agents") ?? 0, "distributor")}, and ${plural(total("trips") ?? 0, "trip")} to bring the nets.`;

  const siteWords = sites.map((site): Words => {
    const served = villages.filter((v) => v.served_by_id === site.id);
    const withDistance = served.map((v) => ({ v, km: num(v, "distance_to_site_km") }));
    const farthest = withDistance.filter((x) => x.km !== null).sort((a, b) => (b.km ?? 0) - (a.km ?? 0))[0];
    const vehicle = codeLabel(String(site.numbers.transport_mode?.final_value ?? ""));
    return {
      heading: `${site.name} (${site.parent_name ?? ""})`,
      lines: [
        `Serves ${served.map((v) => v.name).join(", ")}: ${f(num(site, "population"))} people in ${f(num(site, "households"))} households.`,
        `Distances from your file: ${withDistance.map(({ v, km }) => (km === null ? `${v.name} not known` : `${v.name} ${km} km`)).join(", ")}.` +
          (farthest ? ` The farthest is ${farthest.v.name}, ${farthest.km} km away.` : ""),
        `${plural(num(site, "teams") ?? 0, "team")} of distributors (${f(num(site, "agents"))} people) for ${plural(num(site, "days") ?? 0, "day")}.`,
        `${f(num(site, "nets"))} nets = ${plural(num(site, "bales") ?? 0, "bale")}, brought in ${plural(num(site, "trips") ?? 0, "trip")} by ${vehicle.toLowerCase()}.`,
      ],
    };
  });

  const watch: string[] = [];
  for (const site of sites) {
    const d = num(site, "days");
    if (days !== null && d !== null && d >= days - 1) watch.push(`${site.name} needs ${d} of the ${days} distribution days: little room if something slips.`);
  }
  for (const v of villages) {
    if (!v.boundary_code) watch.push(`${v.name} is not in HCM yet. It is planned, but HCM must add it before the campaign.`);
    if (num(v, "distance_to_site_km") === null) watch.push(`${v.name}: distance to its site is not known.`);
  }
  const userChanges = places.flatMap((p) => Object.entries(p.numbers).filter(([, n]) => n.chosen === "user").map(([field]) => `${p.name} ${fieldLabel(field).toLowerCase()}`));
  if (userChanges.length) watch.push(`Changed by hand: ${userChanges.join(", ")}.`);
  const open = issues.filter((i) => i.status === "open");
  if (open.length) watch.push(`${plural(open.length, "suggestion")} not decided yet.`);
  return { intro, sites: siteWords, watch };
}

export function Output({ plan, onChange }: { plan: Microplan; onChange: () => Promise<void> }) {
  const data = useLoad(
    () => Promise.all([api.plan(plan.id), api.locations(plan.id), api.issues(plan.id), api.rates(plan.id), api.changeLog(plan.id)]),
    [plan.id, plan.status],
  );
  const [copied, setCopied] = useState(false);
  const [showLog, setShowLog] = useState(false);

  if (data.error) return <ErrorNote error={data.error} />;
  if (!data.data) return <Spinner label="Writing your plan…" />;
  const [summary, places, issues, rates, log] = data.data;
  const words = planInWords(plan, summary, places, issues, rates);
  const asText = [words.intro, "", ...words.sites.flatMap((s) => [s.heading, ...s.lines.map((l) => `- ${l}`), ""]), "Things to watch:", ...words.watch.map((w) => `- ${w}`)].join("\n");

  const copy = async () => {
    await navigator.clipboard.writeText(asText);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <>
      <div className="row" style={{ alignItems: "flex-end", marginBottom: 24 }}>
        <div className="grow">
          <h1 className="big">{plan.status === "final" ? "Your plan is final" : "Check, finalise and share"}</h1>
          <p className="lead" style={{ margin: 0 }}>The plan in plain words, the final check, its files, and HCM's campaign file.</p>
        </div>
        <button className="s" onClick={() => void copy()}>{copied ? "Copied ✓" : "Copy text"}</button>
        <button className="s" onClick={() => window.print()}>Print / PDF</button>
      </div>

      <div className="stack" style={{ marginBottom: 28 }}>
        <FinalCheck plan={plan} onChange={onChange} />
        <HcmExport plan={plan} />
      </div>

      <h2>The plan in plain words</h2>
      <div className="c" style={{ padding: "8px 30px 22px", marginBottom: 28 }}>
        <p style={{ fontSize: 19, padding: "20px 0", borderBottom: "1px solid var(--line-soft)", margin: 0 }}>{words.intro}</p>
        {words.sites.map((s) => (
          <div key={s.heading} style={{ padding: "20px 0", borderBottom: "1px solid var(--line-soft)" }}>
            <h3>{s.heading}</h3>
            <ul style={{ margin: 0, paddingLeft: 20 }}>
              {s.lines.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          </div>
        ))}
        <div style={{ paddingTop: 20 }}>
          <h3>Things to watch</h3>
          {words.watch.length ? (
            <ul style={{ margin: 0, paddingLeft: 20 }}>
              {words.watch.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          ) : (
            <p className="muted">Nothing stands out.</p>
          )}
        </div>
      </div>

      <div className="cols">
        <div className="main">
          <div className="row">
            <h2 className="grow" style={{ margin: 0 }}>History</h2>
            <button className="q" onClick={() => setShowLog(!showLog)}>{showLog ? "Hide" : `Show all ${log.length} steps`}</button>
          </div>
          <p className="muted small">Every change, by a person or by the tool, in order.</p>
          {showLog && <History log={log} />}
        </div>
        <aside className="side stack">
          <button className="s" onClick={() => go({ page: "plan", id: plan.id, step: "plan" })}>Back to the plan</button>
        </aside>
      </div>
    </>
  );
}

const COMMAND_WORDS: Record<string, string> = {
  create_microplan: "Plan created",
  receive_files: "File uploaded",
  change_status: "Status changed",
  map_column: "Columns read",
  map_value: "Values matched",
  confirm_mapping: "Sheet confirmed",
  ignore_sheet: "Sheet left out",
  resolve_boundary: "Places matched",
  decide_issue: "Issue decided",
  create_plan_from_ingest: "Plan built",
  set_override: "Number changed",
  choose_value: "Version chosen",
  set_assumption: "Rate changed",
  recalculate: "Recalculated",
  add_settlement: "Village added",
  add_site: "Site added",
  move_settlement: "Village moved",
  remove_place: "Place removed",
  load_reference_data: "Outside data loaded",
  remove_reference_data: "Outside data taken out",
  compare_sources: "Compared with outside data",
  finalise: "Final check",
  export: "Files made",
  fill_hcm_file: "HCM campaign file filled",
  set_position: "Place set",
  set_reference_sources: "Outside sources switched",
};

function show(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "object") return Object.values(value as Record<string, unknown>).map((v) => formatNumber(v)).join(", ");
  return formatNumber(value);
}

function History({ log }: { log: ChangeLogEntry[] }) {
  return (
    <ul className="log c" style={{ padding: "4px 18px" }}>
      {[...log].reverse().map((e) => (
        <li key={e.seq}>
          <span className="seq">{e.seq}</span>
          <span className="grow">
            <strong>{COMMAND_WORDS[e.command] ?? e.command}</strong>
            {e.field && <> · {fieldLabel(e.field)}</>}: {e.before !== null && e.before !== undefined && <>{show(e.before)} → </>}
            {show(e.after)}
            {e.reason && <div className="muted">“{e.reason}”</div>}
          </span>
          <span className="muted small" style={{ textAlign: "right" }}>
            <Chip tone={e.actor_type === "user" ? "blue" : "grey"}>{e.actor_type === "user" ? e.actor_id : e.actor_type}</Chip>
            <div>{when(e.at)}</div>
          </span>
        </li>
      ))}
    </ul>
  );
}
