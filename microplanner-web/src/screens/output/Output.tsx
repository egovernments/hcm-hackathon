import { useState } from "react";
import { api } from "../../api/client";
import type { ChangeLogEntry, Microplan } from "../../api/types";
import { Chip, ErrorNote, Spinner, useLoad } from "../../components/ui";
import { formatValue } from "../../lib/format";
import { planInWords } from "../../lib/planInWords";
import { FinalCheck } from "./FinalCheck";
import { HcmExport } from "./HcmExport";
import { fieldLabel, when } from "../../labels";
import { go } from "../../route";

export function Output({ plan, onChange }: { plan: Microplan; onChange: () => Promise<void> }) {
  const data = useLoad(
    () =>
      Promise.all([
        api.plan(plan.id),
        api.allLocations(plan.id),
        api.issues(plan.id),
        api.rates(plan.id),
        api.changeLog(plan.id),
      ]),
    [plan.id],
    plan.status,
  );
  const [copied, setCopied] = useState(false);
  const [showLog, setShowLog] = useState(false);

  if (data.error) return <ErrorNote error={data.error} />;
  if (!data.data) return <Spinner label="Writing your plan…" />;
  const [summary, places, issues, rates, log] = data.data;
  const words = planInWords(plan, summary, places, issues, rates);
  const asText = [
    words.intro,
    "",
    ...words.sites.flatMap((s) => [s.heading, ...s.lines.map((l) => `- ${l}`), ""]),
    "Things to watch:",
    ...words.watch.map((w) => `- ${w}`),
  ].join("\n");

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
          <p className="lead flush">The plan in plain words, the final check, its files, and HCM's campaign file.</p>
        </div>
        <button className="s" onClick={() => void copy()}>
          {copied ? "Copied ✓" : "Copy text"}
        </button>
        <button className="s" onClick={() => window.print()}>
          Print / PDF
        </button>
      </div>

      <div className="stack" style={{ marginBottom: 28 }}>
        <FinalCheck plan={plan} onChange={onChange} />
        <HcmExport plan={plan} />
      </div>

      <h2>The plan in plain words</h2>
      <div className="c" style={{ padding: "8px 30px 22px", marginBottom: 28 }}>
        <p style={{ fontSize: 19, padding: "20px 0", borderBottom: "1px solid var(--line-soft)", margin: 0 }}>
          {words.intro}
        </p>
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
            <h2 className="grow flush">History</h2>
            <button className="q" onClick={() => setShowLog(!showLog)}>
              {showLog ? "Hide" : `Show all ${log.length} steps`}
            </button>
          </div>
          <p className="muted small">Every change, by a person or by the tool, in order.</p>
          {showLog && <History log={log} />}
        </div>
        <aside className="side stack">
          <button className="s" onClick={() => go({ page: "plan", id: plan.id, step: "plan" })}>
            Back to the plan
          </button>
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

function History({ log }: { log: ChangeLogEntry[] }) {
  return (
    <ul className="log c" style={{ padding: "4px 18px" }}>
      {[...log].reverse().map((e) => (
        <li key={e.seq}>
          <span className="seq">{e.seq}</span>
          <span className="grow">
            <strong>{COMMAND_WORDS[e.command] ?? e.command}</strong>
            {e.field && <> · {fieldLabel(e.field)}</>}:{" "}
            {e.before !== null && e.before !== undefined && <>{formatValue(e.before)} → </>}
            {formatValue(e.after)}
            {e.reason && <div className="muted">“{e.reason}”</div>}
          </span>
          <span className="muted small" style={{ textAlign: "right" }}>
            <Chip tone={e.actor_type === "user" ? "blue" : "grey"}>
              {e.actor_type === "user" ? e.actor_id : e.actor_type}
            </Chip>
            <div>{when(e.at)}</div>
          </span>
        </li>
      ))}
    </ul>
  );
}
