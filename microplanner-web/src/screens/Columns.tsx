import { useState } from "react";
import { api } from "../api/client";
import type { ColumnMapping, Mapping, Microplan, SheetMapping, TemplateField } from "../api/types";
import { Chip, ErrorNote, Spinner, useAction, useLoad } from "../components/ui";
import { codeLabel, fieldLabel, METHOD_LABEL, plural } from "../labels";
import { go } from "../route";
import { RowsPreview } from "./RowsPreview";

const EXTRA_INFO = "extra_info";
const SPECIAL_FIELDS = [EXTRA_INFO, "not_needed", "personal_data", "unmapped"];
const LABEL_MAX = 60; // as in the backend's schemas

export function Columns({ plan, onChange }: { plan: Microplan; onChange: () => Promise<void> }) {
  const mapping = useLoad(() => api.mapping(plan.id), [plan.id]);
  const files = useLoad(() => api.files(plan.id), [plan.id]);
  const action = useAction();

  /** Every mapping change answers with the whole screen: just show it. */
  const apply = async (call: () => Promise<Mapping>) => {
    const next = await action.run(call);
    if (next) {
      mapping.setData(next);
      await onChange();
    }
  };

  const matchPlaces = async () => {
    const places = await action.run(() => api.matchPlaces(plan.id));
    if (places) {
      await onChange();
      go({ page: "plan", id: plan.id, step: "places" });
    }
  };

  if (mapping.error) return <ErrorNote error={mapping.error} />;
  if (!mapping.data) return <Spinner label="Loading the columns…" />;
  const m = mapping.data;
  const fileName = (id: string) => files.data?.find((f) => f.id === id)?.original_name ?? "";
  const live = m.sheets.filter((s) => s.status !== "ignored");
  const waiting = m.sheets.filter((s) => s.status === "pending");
  const villages = live.reduce((sum, s) => sum + (s.rows_kept ?? 0), 0);
  const skipped = live.reduce((sum, s) => sum + (s.rows_skipped ?? 0), 0);
  const removed = live.flatMap((s) => s.columns).filter((c) => c.field === "personal_data").length;

  if (!m.sheets.length) {
    return (
      <div className="c pad">
        <h2>Your files have not been read yet</h2>
        <button className="b" disabled={action.busy} onClick={() => void apply(() => api.proposeMapping(plan.id))}>
          {action.busy ? "Reading…" : "Read my files"}
        </button>
        <ErrorNote error={action.error} />
      </div>
    );
  }

  return (
    <>
      <h1>
        {m.ready ? (
          <>
            All files understood <span style={{ color: "var(--green)" }}>✓</span>
          </>
        ) : (
          `${plural(waiting.length, "sheet")} to check`
        )}
      </h1>
      <p className="lead">
        {m.ready
          ? "Here is how we read them. Change anything that looks wrong, then match the places with HCM."
          : "We read every column. Check the ones marked, then confirm each sheet."}
      </p>

      {m.ready && (
        <div className="c pad row" style={{ gap: "24px 56px", marginBottom: 24 }}>
          <div>
            <div style={{ fontSize: 72, fontWeight: 700, lineHeight: 1 }}>{villages}</div>
            <div>rows used</div>
          </div>
          <ul style={{ flex: "1 1 360px", margin: 0, paddingLeft: 20, fontSize: 18 }}>
            <li>
              {plural(live.length, "sheet")} in use
              {m.sheets.length > live.length ? `, ${m.sheets.length - live.length} left out` : ""}.
            </li>
            <li>{plural(skipped, "row")} skipped (headers, totals, empty rows).</li>
            {removed > 0 && <li>{plural(removed, "column")} with personal data removed for privacy.</li>}
            {m.values.length > 0 && (
              <li>{plural(m.values.length, "category value")} matched to the template's codes.</li>
            )}
          </ul>
        </div>
      )}

      <ErrorNote error={action.error} />

      <div className="stack">
        {m.sheets.map((sheet) => (
          <SheetCard
            key={sheet.id}
            sheet={sheet}
            fileName={fileName(sheet.uploaded_file_id)}
            fields={m.fields}
            busy={action.busy}
            planId={plan.id}
            onColumn={(letter, field, label) => apply(() => api.setColumn(plan.id, sheet.id, letter, field, label))}
            onConfirm={() => apply(() => api.confirmSheet(plan.id, sheet.id))}
            onIgnore={(reason) => apply(() => api.ignoreSheet(plan.id, sheet.id, reason))}
            onHeaderRow={(row) => apply(() => api.remapSheet(plan.id, sheet.id, row))}
          />
        ))}
      </div>

      {m.values.length > 0 && (
        <ValuesCard
          mapping={m}
          busy={action.busy}
          onValue={(id, code) => apply(() => api.setValue(plan.id, id, code))}
        />
      )}

      <div className="row" style={{ marginTop: 28 }}>
        <button className="b" disabled={!m.ready || action.busy} onClick={() => void matchPlaces()}>
          {action.busy ? "Working…" : "Next: match places with HCM"}
        </button>
        {!m.ready && (
          <span className="muted">
            {m.sheets.length > 0 && m.sheets.every((s) => s.status === "ignored")
              ? "Every sheet is left out, so there is nothing to plan with. Use the sheet with the villages and their people, or add another file."
              : "Confirm or leave out every sheet first."}
          </span>
        )}
      </div>
    </>
  );
}

function SheetCard(props: {
  sheet: SheetMapping;
  fileName: string;
  fields: TemplateField[];
  busy: boolean;
  planId: string;
  onColumn: (letter: string, field: string, label?: string) => Promise<void>;
  onConfirm: () => Promise<void>;
  onIgnore: (reason?: string) => Promise<void>;
  onHeaderRow: (row: number | null) => Promise<void>;
}) {
  const { sheet } = props;
  const [open, setOpen] = useState(sheet.status === "pending");
  const [rows, setRows] = useState(false);
  const [headerRow, setHeaderRow] = useState(String(sheet.header_row_number ?? ""));
  const toCheck = sheet.columns.filter((c) => !c.is_confirmed).length;
  const competing = new Set(Object.values(sheet.competing_columns).flat());

  return (
    <div className="c pad">
      <div className="row">
        <div className="grow">
          <h3 className="flush">{props.fileName}</h3>
          <span className="muted small">
            Sheet “{sheet.sheet_name}” ·{" "}
            {sheet.header_row_number === null ? "no header row found" : `header on row ${sheet.header_row_number}`}
            {sheet.rows_kept !== null && ` · ${sheet.rows_kept} rows used, ${sheet.rows_skipped} skipped`}
          </span>
        </div>
        {sheet.status === "used" && <Chip tone="green">Confirmed ✓</Chip>}
        {sheet.status === "ignored" && <Chip>Left out</Chip>}
        {sheet.status === "ignored" && !open && (
          <button className="s small" disabled={props.busy} onClick={() => void props.onHeaderRow(null)}>
            Use this sheet
          </button>
        )}
        {sheet.status === "pending" &&
          (toCheck ? (
            <Chip tone="amber">{plural(toCheck, "column")} to check</Chip>
          ) : (
            <Chip tone="blue">Ready to confirm</Chip>
          ))}
        <button className="q" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? "Hide columns" : "See columns"}
        </button>
      </div>

      {sheet.status === "ignored" && sheet.ignore_reason && (
        <p className="muted small flush">Why it is left out: {leftOutWords(sheet.ignore_reason)}</p>
      )}

      {sheet.open_points.length > 0 && (
        <div className="note" style={{ marginTop: 12 }}>
          <strong>Before you confirm:</strong>
          <ul style={{ margin: "6px 0 0", paddingLeft: 20 }}>
            {sheet.open_points.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      )}

      {open && (
        <div className="rise" style={{ marginTop: 14 }}>
          <div className="c scroll">
            <table className="t">
              <thead>
                <tr>
                  <th style={{ width: 60 }}>Col</th>
                  <th>Your column</th>
                  <th>We read it as</th>
                  <th>How</th>
                </tr>
              </thead>
              <tbody>
                {sheet.columns.map((c) => (
                  <ColumnRow
                    key={c.column_letter}
                    column={c}
                    fields={props.fields}
                    competing={competing.has(c.column_letter)}
                    disabled={props.busy || sheet.status !== "pending"}
                    onChange={(field, label) => props.onColumn(c.column_letter, field, label)}
                  />
                ))}
              </tbody>
            </table>
          </div>
          <div className="row" style={{ marginTop: 14 }}>
            {sheet.status === "pending" && (
              <button
                className="b"
                disabled={props.busy || sheet.open_points.length > 0}
                onClick={() => void props.onConfirm()}
              >
                Confirm this sheet
              </button>
            )}
            {sheet.status !== "ignored" ? (
              <button className="s" disabled={props.busy} onClick={() => void props.onIgnore("Not part of the plan")}>
                Leave this sheet out
              </button>
            ) : (
              <button className="s" disabled={props.busy} onClick={() => void props.onHeaderRow(null)}>
                Use this sheet again
              </button>
            )}
            <span className="grow" />
            <label className="row small">
              Header is on row
              <input
                className="i"
                style={{ width: 80, height: 40 }}
                inputMode="numeric"
                value={headerRow}
                onChange={(e) => setHeaderRow(e.target.value)}
              />
            </label>
            <button
              className="q"
              disabled={props.busy || !/^\d+$/.test(headerRow)}
              onClick={() => void props.onHeaderRow(Number(headerRow))}
            >
              Read again
            </button>
            <button className="q" onClick={() => setRows(!rows)}>
              {rows ? "Hide rows" : "See rows"}
            </button>
          </div>
          {rows && <RowsPreview planId={props.planId} sheetId={sheet.id} />}
        </div>
      )}
    </div>
  );
}

function ColumnRow(props: {
  column: ColumnMapping;
  fields: TemplateField[];
  competing: boolean;
  disabled: boolean;
  onChange: (field: string, label?: string) => Promise<void>;
}) {
  const c = props.column;
  const options = [...props.fields.map((f) => f.field), ...SPECIAL_FIELDS];
  const confidence = c.ai_confidence ?? c.rule_score;
  const [naming, setNaming] = useState(false);
  const kept = c.field === EXTRA_INFO;
  return (
    <tr>
      <td className="muted">{c.column_letter}</td>
      <th scope="row">{c.header_text ?? <span className="muted">(no header)</span>}</th>
      <td>
        <div className="row tight">
          <select
            className="i"
            style={{ height: 40, width: "auto", minWidth: 210 }}
            aria-label={`Meaning of ${c.header_text ?? `column ${c.column_letter}`}`}
            value={naming ? EXTRA_INFO : c.field}
            disabled={props.disabled}
            onChange={(e) => {
              const toKeep = e.target.value === EXTRA_INFO;
              setNaming(toKeep);
              if (!toKeep) void props.onChange(e.target.value);
            }}
          >
            {options.map((f) => (
              <option key={f} value={f}>
                {fieldLabel(f)}
              </option>
            ))}
          </select>
          {c.is_confirmed ? (
            <span style={{ color: "var(--green)" }} aria-label="confirmed">
              ✓
            </span>
          ) : (
            !props.disabled &&
            !naming && (
              <button className="q" onClick={() => void props.onChange(c.field, c.extra_label ?? undefined)}>
                Looks right
              </button>
            )
          )}
          {props.competing && <Chip tone="amber">Another column seems to mean this too</Chip>}
        </div>
        {kept && !naming && (
          <div className="small gap-above">
            Kept as “{c.extra_label}”. It is shown in the plan and its Excel file, and changes no number.{" "}
            {!props.disabled && (
              <button className="q small" onClick={() => setNaming(true)}>
                Change the name
              </button>
            )}
          </div>
        )}
        {naming && (
          <KeepForm
            name={c.extra_label ?? c.header_text ?? ""}
            onSave={async (label) => {
              await props.onChange(EXTRA_INFO, label);
              setNaming(false);
            }}
            onCancel={() => setNaming(false)}
          />
        )}
        {c.ai_reason && (
          <div className="muted small" style={{ marginTop: 4 }}>
            {c.ai_reason}
          </div>
        )}
      </td>
      <td className="small">
        <span className="muted">{METHOD_LABEL[c.method] ?? c.method}</span>
        {confidence !== null && c.method !== "user" && (
          <span className="muted"> · {Math.round(confidence <= 1 ? confidence * 100 : confidence)}%</span>
        )}
      </td>
    </tr>
  );
}

/** The name to keep a column under that the plan has no use for. */
function KeepForm({
  name,
  onSave,
  onCancel,
}: {
  name: string;
  onSave: (label: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [label, setLabel] = useState(name);
  return (
    <form
      className="row tight gap-above rise"
      onSubmit={(e) => {
        e.preventDefault();
        void onSave(label.trim());
      }}
    >
      <label className="small">
        Name in the plan
        <input className="i" value={label} maxLength={LABEL_MAX} onChange={(e) => setLabel(e.target.value)} />
      </label>
      <button className="s" disabled={!label.trim()}>
        Keep it
      </button>
      <button type="button" className="q" onClick={onCancel}>
        Cancel
      </button>
    </form>
  );
}

function ValuesCard({
  mapping,
  busy,
  onValue,
}: {
  mapping: Mapping;
  busy: boolean;
  onValue: (id: string, code: string | null) => Promise<void>;
}) {
  const byField = new Map<string, typeof mapping.values>();
  for (const v of mapping.values) byField.set(v.field, [...(byField.get(v.field) ?? []), v]);
  const codes = (field: string) => mapping.fields.find((f) => f.field === field)?.codes ?? [];

  return (
    <div className="c pad" style={{ marginTop: 20 }}>
      <h3>Words in your files</h3>
      <p className="muted small">Different spellings of the same thing count once, for the whole plan.</p>
      <div className="cols" style={{ gap: 20 }}>
        {[...byField.entries()].map(([field, values]) => (
          <div key={field} style={{ flex: "1 1 320px" }}>
            <strong>{fieldLabel(field)}</strong>
            <table className="t">
              <tbody>
                {values.map((v) => (
                  <tr key={v.id}>
                    <td>
                      “{v.raw_value}” <span className="muted small">({plural(v.row_count, "row")})</span>
                    </td>
                    <td>
                      <select
                        className="i"
                        style={{ height: 40 }}
                        value={v.code ?? ""}
                        disabled={busy}
                        onChange={(e) => void onValue(v.id, e.target.value || null)}
                      >
                        <option value="">No code fits</option>
                        {codes(field).map((code) => (
                          <option key={code} value={code}>
                            {codeLabel(code)}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      {v.is_confirmed ? (
                        <span style={{ color: "var(--green)" }} aria-label="confirmed">
                          ✓
                        </span>
                      ) : (
                        <button className="q" disabled={busy} onClick={() => void onValue(v.id, v.code)}>
                          Looks right
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </div>
    </div>
  );
}

/** The server's reason, in the words of this screen. */
export function leftOutWords(reason: string): string {
  const missing = /^No column for (.+)$/i.exec(reason.trim());
  if (!missing) return reason;
  const fields = (missing[1] ?? "").replace("settlement", "the villages").replace("population", "their people");
  return `we found no column for ${fields}. If they are here under another name, use this sheet and choose the columns.`;
}
