// Put the final plan's targets into HCM's own campaign file (L8). The user downloads the file from HCM's admin
// console, sees what would go where, and gets the same file back with only the target cells filled.
// The file is never stored on our side: it also has the campaign's users and their passwords.

import { useState, type ReactNode } from "react";
import { api } from "../../api/client";
import type { HcmExport as Preview, Microplan, PlanVillage } from "../../api/types";
import { Chip, ErrorNote, useAction } from "../../components/ui";
import { formatNumber, plural } from "../../labels";

export function HcmExport({ plan }: { plan: Microplan }) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [columns, setColumns] = useState<Record<string, string | null>>({});
  const [saved, setSaved] = useState<string | null>(null);
  const action = useAction();
  const isFinal = plan.status === "final";

  const look = async (f: File, cols: Record<string, string | null>) => {
    setSaved(null);
    const p = await action.run(() => api.hcmPreview(plan.id, f, cols));
    if (p) setPreview(p);
  };

  const choose = async (key: string, measure: string) => {
    if (!file) return;
    const next = { ...columns, [key]: measure === "" ? null : measure };
    setColumns(next);
    await look(file, next);
  };

  const fill = async () => {
    if (!file) return;
    const name = await action.run(() => api.hcmFill(plan.id, file, columns));
    if (name) setSaved(name);
  };

  return (
    <div className="c pad stack" style={{ gap: 12 }}>
      <div className="row">
        <h2 className="grow flush">Send the targets to HCM</h2>
        {!isFinal && <Chip>After the plan is final</Chip>}
      </div>
      <p className="small flush">
        Download the campaign file from HCM's admin console and choose it here. You get the same file back with the
        targets of this plan in it, ready to upload to HCM. Only the target cells change. The file is not kept here.
      </p>
      {isFinal && (
        <input
          className="i"
          type="file"
          aria-label="HCM campaign file"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          onChange={(e) => {
            const f = e.target.files?.[0] ?? null;
            setFile(f);
            setPreview(null);
            setColumns({});
            if (f) void look(f, {});
          }}
        />
      )}
      <ErrorNote error={action.error} />
      {action.busy && !preview && <span className="muted small">Reading the file…</span>}

      {preview && (
        <div className="stack rise" style={{ gap: 12 }}>
          <p className="flush">
            <strong>
              {preview.villages_filled} of {plural(preview.villages_in_plan, "village")} in the plan
            </strong>{" "}
            get their targets in sheet “{preview.sheet}” ({plural(preview.villages_in_file, "village")} in the file),
            from version {preview.version}.
          </p>

          <div className="scroll">
            <table className="t small">
              <thead>
                <tr>
                  <th>Column in HCM's file</th>
                  <th>Gets</th>
                  <th className="r">Plan total</th>
                  <th className="r">Written</th>
                </tr>
              </thead>
              <tbody>
                {preview.columns.map((c) => (
                  <tr key={c.key}>
                    <td>
                      <strong>{c.column}</strong> {c.label}
                    </td>
                    <td>
                      <select
                        className="i"
                        style={{ width: "auto" }}
                        value={c.measure ?? ""}
                        disabled={action.busy}
                        onChange={(e) => void choose(c.key, e.target.value)}
                      >
                        <option value="">Leave it alone</option>
                        {Object.entries(preview.measures).map(([code, label]) => (
                          <option key={code} value={code}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="r">{c.measure ? formatNumber(c.plan_total) : "—"}</td>
                    <td className="r">
                      {c.measure ? formatNumber(c.written_total) : "—"}
                      {c.replaced > 0 && <div className="muted">replaces {plural(c.replaced, "cell")}</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <LeftOut
            title="Not in HCM, so not written"
            hint="Ask HCM to add them, then fill the file again."
            villages={preview.without_code}
          />
          <LeftOut
            title="In HCM, but not in this campaign's file"
            hint="Add them to the campaign in HCM, download the file again."
            villages={preview.not_in_file}
          />
          {preview.added_together.length > 0 && (
            <Section
              title={`${plural(preview.added_together.length, "village")} of HCM get several places of the plan, added together`}
            >
              {preview.added_together.map((group, i) => (
                <li key={i}>
                  {group.map((v) => v.name).join(" + ")} → {group[0]?.boundary_code}
                </li>
              ))}
            </Section>
          )}
          {preview.refused.length > 0 && (
            <Section
              title={`${plural(preview.refused.length, "number")} HCM does not take (it needs 1 or more); those cells stay empty`}
            >
              {preview.refused.map((r, i) => (
                <li key={i}>
                  {r.name}, column {r.column}: {formatNumber(r.value)}
                </li>
              ))}
            </Section>
          )}
          {preview.not_in_plan.length > 0 && (
            <p className="muted small flush">
              {preview.not_in_plan.length === 1
                ? "1 village of the file is"
                : `${preview.not_in_plan.length} villages of the file are`}{" "}
              not in this plan and stay as they are
              {preview.not_in_plan.some((v) => v.has_numbers) && " (some already have numbers from someone else)"}.
            </p>
          )}

          <div className="row">
            <button className="b" disabled={action.busy} onClick={() => void fill()}>
              Download the filled file
            </button>
            {saved && <span className="up small">Saved {saved}. Upload it in HCM's admin console.</span>}
          </div>
        </div>
      )}
    </div>
  );
}

function LeftOut({ title, hint, villages }: { title: string; hint: string; villages: PlanVillage[] }) {
  if (!villages.length) return null;
  return (
    <Section title={`${title}: ${plural(villages.length, "village")}`} hint={hint}>
      {villages.map((v, i) => (
        <li key={i}>
          {v.name}
          {v.boundary_code && <span className="muted"> ({v.boundary_code})</span>}
        </li>
      ))}
    </Section>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <div className="note flush">
      <strong>{title}</strong>
      {hint && <div className="small">{hint}</div>}
      <ul className="small list">{children}</ul>
    </div>
  );
}
