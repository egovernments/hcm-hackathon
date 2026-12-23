import { useEffect, useState } from "react";
import { api } from "../api/client";
import type { PlanNumberDetail, Slot } from "../api/types";
import { Chip, ErrorNote, Spinner, useAction, useLoad } from "../components/ui";
import { codeLabel, fieldLabel, formatNumber, rateLabel, SLOT_LABEL, when } from "../labels";

/** "Where does this come from": every version of one number, and the way to change it. */
export function NumberDrawer(props: {
  planId: string;
  locationId: string;
  field: string;
  vehicles: string[];
  editable: boolean;
  onClose: () => void;
  onChanged: (what: string) => Promise<void>;
}) {
  const detail = useLoad(() => api.location(props.planId, props.locationId), [props.planId, props.locationId]);
  const action = useAction();
  const [value, setValue] = useState("");
  const [reason, setReason] = useState("");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && props.onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [props.onClose]);

  const place = detail.data;
  const n: PlanNumberDetail | undefined = place?.numbers[props.field];
  const isVehicle = props.field === "transport_mode";
  const label = fieldLabel(props.field);

  const change = async (body: { value: number | string; reason: string } | { choose: Slot; reason: string }, what: string) => {
    const next = await action.run(() => api.changeNumber(props.planId, props.locationId, props.field, body));
    if (next) {
      detail.setData(next);
      setValue("");
      setReason("");
      await props.onChanged(`${place?.name}: ${what}`);
    }
  };

  const ownValue = isVehicle ? value : Number(value);
  const canSave = reason.trim() && value !== "" && (isVehicle || Number.isFinite(ownValue));

  return (
    <>
      <div className="scrim" onClick={props.onClose} />
      <aside className="drawer rise" role="dialog" aria-label={`Where ${label} comes from`}>
        <div className="row">
          <span className="muted grow" style={{ fontWeight: 600 }}>Where does this come from?</span>
          <button className="q" onClick={props.onClose}>Close</button>
        </div>
        <ErrorNote error={detail.error} />
        {!place && !detail.error && <Spinner label="Loading…" />}
        {place && n && (
          <>
            <h2 style={{ marginTop: 6 }}>
              {place.name}: {label}
            </h2>
            <p style={{ fontSize: 40, fontWeight: 700, margin: "0 0 4px" }}>
              {formatNumber(n.final_value)} <span className="muted" style={{ fontSize: 18 }}>{n.unit}</span>
            </p>
            <p>
              <Chip tone={n.chosen === "user" ? "blue" : n.chosen === "file" ? "green" : "grey"}>{SLOT_LABEL[n.chosen]}</Chip>{" "}
              {n.flags.map((f) => (
                <Chip key={f} tone="amber">{f.replace(/_/g, " ")}</Chip>
              ))}
            </p>

            <div className="stack" style={{ gap: 10, margin: "14px 0 20px" }}>
              <SlotCard slot="file" on={n.chosen === "file"} value={n.file_value} editable={props.editable} busy={action.busy} onUse={(r) => change({ choose: "file", reason: r }, `${label}: use the file's value`)}>
                {n.source ? (
                  <>
                    <strong>{n.source.file}</strong> · sheet “{n.source.sheet}” · cell <strong>{n.source.cell}</strong>
                    <div>Typed as “{String(n.source.text)}”</div>
                  </>
                ) : (
                  "Not in your files"
                )}
                {n.filled_down_from && <div>The cell was empty: taken from {n.filled_down_from} above it.</div>}
              </SlotCard>
              <SlotCard slot="computed" on={n.chosen === "computed"} value={n.computed_value} editable={props.editable} busy={action.busy} onUse={(r) => change({ choose: "computed", reason: r }, `${label}: use the calculated value`)}>
                {n.formula ? <Formula text={n.formula} /> : "Not calculated"}
              </SlotCard>
              <SlotCard slot="user" on={n.chosen === "user"} value={n.user_value} editable={props.editable} busy={action.busy} onUse={(r) => change({ choose: "user", reason: r }, `${label}: use your value`)}>
                {n.user_value !== null ? (
                  <>
                    “{n.user_reason}”{n.updated_at && <div>{n.updated_by} · {when(n.updated_at)}</div>}
                  </>
                ) : (
                  "No change by a person"
                )}
              </SlotCard>
            </div>

            {props.editable ? (
              <div className="c pad">
                <h3>Use your own {label.toLowerCase()}</h3>
                {isVehicle ? (
                  <select className="i" value={value} onChange={(e) => setValue(e.target.value)} style={{ marginBottom: 10 }}>
                    <option value="">Pick a vehicle</option>
                    {props.vehicles.map((v) => (
                      <option key={v} value={v}>{codeLabel(v)}</option>
                    ))}
                  </select>
                ) : (
                  <input className="i" inputMode="decimal" placeholder="New value" value={value} onChange={(e) => setValue(e.target.value)} style={{ marginBottom: 10 }} />
                )}
                <textarea className="i" placeholder="Why? (required, kept in the history)" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} />
                <ErrorNote error={action.error} />
                <button className="b" style={{ marginTop: 10 }} disabled={!canSave || action.busy} onClick={() => void change({ value: ownValue, reason: reason.trim() }, `${label} = ${formatNumber(ownValue)}`)}>
                  {action.busy ? "Saving…" : "Save and recalculate"}
                </button>
              </div>
            ) : (
              <p className="note">The plan is open for changes in the files. Build it again to change numbers.</p>
            )}
          </>
        )}
        {place && !n && <p className="muted">{place.name} has no {label.toLowerCase()}.</p>}
      </aside>
    </>
  );
}

function SlotCard(props: {
  slot: Slot;
  on: boolean;
  value: unknown;
  editable: boolean;
  busy: boolean;
  onUse: (reason: string) => Promise<void>;
  children: React.ReactNode;
}) {
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const has = props.value !== null && props.value !== undefined;
  return (
    <div className={`slot ${props.on ? "on" : ""}`}>
      <div className="row" style={{ gap: 8 }}>
        <strong className="grow">{SLOT_LABEL[props.slot]}</strong>
        <strong>{formatNumber(props.value)}</strong>
        {props.on && <Chip tone="blue">Counts</Chip>}
      </div>
      <div className="muted small" style={{ marginTop: 4 }}>{props.children}</div>
      {has && !props.on && props.editable && !asking && (
        <button className="q small" onClick={() => setAsking(true)}>Use this one</button>
      )}
      {asking && (
        <div className="row" style={{ gap: 8, marginTop: 8 }}>
          <input className="i grow" style={{ flex: "1 1 160px", height: 40 }} placeholder="Why?" value={reason} onChange={(e) => setReason(e.target.value)} />
          <button className="s" disabled={!reason.trim() || props.busy} onClick={() => void props.onUse(reason.trim())}>Use</button>
        </div>
      )}
    </div>
  );
}

/** The formula in words the planner knows: rate keys become their labels. */
function Formula({ text }: { text: string }) {
  const words = text.replace(/[a-z][a-z_]+/g, (w) => (["round", "ceil", "max", "min", "lookup", "sum"].includes(w) ? w : w.startsWith("sum_") ? `sum of ${fieldLabel(w.slice(4)).toLowerCase()}` : rateLabel(w).toLowerCase()));
  return <code style={{ whiteSpace: "normal" }}>{words}</code>;
}
