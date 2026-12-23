// The final check (L5): run the checks, make the plan final, download its files, reopen it for a change.

import { useState } from "react";
import { api } from "../api/client";
import type { Check, Microplan, PlanOutput } from "../api/types";
import { Chip, ErrorNote, Spinner, useAction, useLoad } from "../components/ui";
import { formatNumber, plural, when } from "../labels";

const CHECK_WORDS: Record<string, { name: string; what: string }> = {
  row_accounting: { name: "Every row accounted for", what: "Each row of the files is used or has a reason to be skipped." },
  cell_round_trip: { name: "Numbers match the files", what: "Every number taken from a file is still the one in its cell." },
  population_total: { name: "Population adds up", what: "The villages add up to the plan's total." },
  difference_explained: { name: "Every change explained", what: "Where the plan differs from the files, a logged change says why." },
  subtotal_match: { name: "File totals agree", what: "Total rows in the files match the plan (a warning, not a stop)." },
  rollup_match: { name: "Areas add up", what: "Sites, health areas and the district add up." },
  ai_wrote_no_numbers: { name: "The AI wrote no numbers", what: "The AI only read columns; every number is from a file, a formula or a person." },
  no_blocking_issues: { name: "Nothing blocking open", what: "Every blocking problem is decided." },
  coverage: { name: "Coverage", what: "How many villages have an HCM boundary (for information)." },
};

function checkWords(name: string) {
  return CHECK_WORDS[name] ?? { name: name.replace(/_/g, " "), what: "" };
}

function show(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "object") {
    return Object.entries(value as Record<string, unknown>)
      .map(([k, v]) => `${k.replace(/_/g, " ")} ${formatNumber(v)}`)
      .join(", ");
  }
  return formatNumber(value);
}

function failureText(f: unknown): string {
  if (typeof f === "string") return f;
  if (f && typeof f === "object") return show(f);
  return String(f);
}

export function FinalCheck({ plan, onChange }: { plan: Microplan; onChange: () => Promise<void> }) {
  const data = useLoad(() => Promise.all([api.checks(plan.id), api.outputs(plan.id)]), [plan.id, plan.status]);
  const action = useAction();
  const [reopening, setReopening] = useState(false);
  const [reason, setReason] = useState("");
  const [saved, setSaved] = useState<string | null>(null);

  if (data.error) return <ErrorNote error={data.error} />;
  if (!data.data) return <Spinner label="Loading the final check…" />;
  const [checks, outputs] = data.data;
  const isFinal = plan.status === "final";
  const failed = checks.filter((c) => !c.passed && c.is_hard);
  const newest = outputs[0]?.version;
  const current = outputs.filter((o) => o.version === newest);

  const finalise = async () => {
    const result = await action.run(() => api.finalise(plan.id));
    if (result) {
      data.setData([result.checks, result.outputs]);
      await onChange();
    }
  };

  const reopen = async () => {
    const ok = await action.run(() => api.reopenReview(plan.id, reason.trim()));
    if (ok) {
      setReopening(false);
      setReason("");
      await onChange();
    }
  };

  const download = async (o: PlanOutput) => {
    const name = await action.run(() => api.downloadOutput(plan.id, o.id));
    if (name) setSaved(name);
  };

  return (
    <div className="c pad stack" style={{ gap: 12 }}>
      <div className="row">
        <h2 className="grow" style={{ margin: 0 }}>{isFinal ? `Final: version ${newest ?? 1}` : "Final check"}</h2>
        {isFinal ? <Chip tone="green">Final</Chip> : checks.length > 0 && failed.length > 0 ? <Chip tone="red">{plural(failed.length, "check")} failed</Chip> : null}
      </div>

      {!isFinal && (
        <>
          <p className="small" style={{ margin: 0 }}>
            Nine checks make sure the plan can be trusted. If every one that matters passes, the plan becomes final and its files
            are made. You can still change it afterwards; that makes a new version.
          </p>
          <div className="row">
            <button className="b" disabled={action.busy || plan.status !== "issue_review"} onClick={() => void finalise()}>
              {action.busy ? "Checking…" : checks.length ? "Check again and finalise" : "Check and finalise"}
            </button>
            {plan.status !== "issue_review" && <span className="muted small">Build the plan first.</span>}
          </div>
        </>
      )}
      <ErrorNote error={action.error} />

      {checks.length > 0 && <Checks checks={checks} />}

      {current.length > 0 && (
        <div className="stack" style={{ gap: 6 }}>
          <h3 style={{ margin: "6px 0 0" }}>Files</h3>
          {current.map((o) => (
            <div key={o.id} className="row" style={{ gap: 8 }}>
              <span className="grow">
                <strong>{o.format === "xlsx" ? "Excel workbook" : o.format === "package_json" ? "Plan package (JSON)" : o.format}</strong>
                <span className="muted small"> · version {o.version} · {when(o.created_at)} · quality {Math.round(o.quality_score * 100)}%</span>
              </span>
              <button className="s" disabled={action.busy} onClick={() => void download(o)}>Download</button>
            </div>
          ))}
          {saved && <span className="up small">Saved {saved}</span>}
          {outputs.length > current.length && (
            <span className="muted small">Earlier versions keep their files: {plural(outputs.length - current.length, "file")}.</span>
          )}
        </div>
      )}

      {isFinal && !reopening && (
        <div className="row">
          <button className="q" onClick={() => setReopening(true)}>Change the plan (makes a new version)</button>
        </div>
      )}
      {reopening && (
        <div className="stack rise" style={{ gap: 8 }}>
          <input className="i" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why? e.g. the district counted two villages again" maxLength={1000} />
          <div className="row">
            <button className="b" disabled={action.busy || !reason.trim()} onClick={() => void reopen()}>Reopen</button>
            <button className="q" onClick={() => setReopening(false)}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}

function Checks({ checks }: { checks: Check[] }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
      {checks.map((c) => {
        const words = checkWords(c.check_name);
        const tone = c.passed ? "green" : c.is_hard ? "red" : "amber";
        return (
          <li key={c.check_name} style={{ padding: "8px 0", borderTop: "1px solid var(--line-soft)" }}>
            <div className="row" style={{ gap: 8 }}>
              <Chip tone={tone}>{c.passed ? "✓ Passed" : c.is_hard ? "Failed" : "Warning"}</Chip>
              <strong className="grow">{words.name}</strong>
              {(c.failures.length > 0 || c.expected !== null) && (
                <button className="q small" onClick={() => setOpen(open === c.check_name ? null : c.check_name)}>
                  {open === c.check_name ? "Hide" : "Details"}
                </button>
              )}
            </div>
            {open === c.check_name && (
              <div className="small rise" style={{ marginTop: 4 }}>
                {words.what && <div className="muted">{words.what}</div>}
                <div>Expected {show(c.expected)}, found {show(c.actual)}.</div>
                {c.failures.length > 0 && (
                  <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
                    {c.failures.slice(0, 10).map((f, i) => (
                      <li key={i}>{failureText(f)}</li>
                    ))}
                    {c.failures.length > 10 && <li className="muted">and {c.failures.length - 10} more</li>}
                  </ul>
                )}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
