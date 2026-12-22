import { useState } from "react";
import { ACTORS, CONTEXT_FIELDS, REASONS, STATUS, TRAIL_ACTION, CONTACT, ACTION_TYPES } from "../utils/constants.js";
import { fillHours, formatDateTime, formatEvidence, formatTime, formatDate, plural, safeEvidence } from "../utils/format.js";
import { Button } from "./ui.jsx";

/** Measured value against the rule's limit, as a bar with a limit marker. */
export function MeasureBar({ measured, threshold, unit }) {
  const max = Math.max(measured, threshold) * 1.25 || 1;
  const pctUnit = (unit || "").startsWith("%");
  const show = (v) => (pctUnit ? `${v}%` : v);
  return (
    <div className="fw-measure">
      <div className="bar" role="img" aria-label={`Measured ${show(measured)}, limit ${show(threshold)}`}>
        <div className="fill" style={{ width: `${(measured / max) * 100}%` }} />
        <div className="limit" style={{ left: `calc(${(threshold / max) * 100}% - 1px)` }} />
      </div>
      <div className="legend">
        <span>
          Measured <b className="fw-num">{show(measured)}</b>
        </span>
        <span>
          Limit <b className="fw-num">{show(threshold)}</b>
        </span>
      </div>
      <div className="fw-tiny fw-muted">{pctUnit ? unit.slice(1).trim() : unit}</div>
    </div>
  );
}

export function EvidenceTable({ evidence, tz }) {
  const { shown: entries, hidden } = safeEvidence(evidence);
  const note = hidden > 0 && <p className="fw-muted fw-small">{plural(hidden, "item")} not shown, because of possible private data.</p>;
  if (!entries.length) return note || <p className="fw-muted fw-small">No evidence recorded.</p>;
  return (
    <>
    <table className="fw-evidence">
      <caption className="fw-sr">Data behind the flag</caption>
      <tbody>
        {entries.map(([key, value]) => {
          const { label, text } = formatEvidence(key, value, tz);
          return (
            <tr key={key}>
              <th scope="row">{label}</th>
              <td className="fw-num">{text}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
    {note}
    </>
  );
}

const MOVES = new Set(["START_REVIEW", "CONFIRM", "RECORD_ACTION", "CLOSE", "DISMISS"]);

function describeValue(key, value) {
  if (value == null || value === "") return "cleared";
  if (key === "contact_made") return CONTACT[value] || value;
  if (key === "action_type") return ACTION_TYPES[value] || value;
  if (key === "action_due") return formatDate(value);
  if (key === "linked_flag_ids") return value.map((id) => `#${id}`).join(", ") || "none";
  return `“${value}”`;
}

/** The audit trail, oldest first. `changes` holds the context fields a step set, with their new values. */
export function Trail({ trail = [], tz, limit }) {
  const items = limit ? trail.slice(-limit) : trail;
  return (
    <ol className="fw-trail">
      {items.map((e, i) => {
        const cls = MOVES.has(e.action) ? "move" : e.action === "EMAIL_FAILED" ? "failed" : ["EMAIL_SENT", "ESCALATED"].includes(e.action) ? "alert" : "";
        const step = e.from_status && e.to_status ? ` · ${STATUS[e.from_status]?.label} → ${STATUS[e.to_status]?.label}` : "";
        const changes = e.changes ? Object.keys(e.changes) : [];
        return (
          <li key={`${e.at}-${i}`} className={cls}>
            <div className="what">
              {TRAIL_ACTION[e.action] || e.action}
              <span className="fw-muted" style={{ fontWeight: 400 }}>{step}</span>
            </div>
            <div className="when">
              {formatTime(e.at, tz)} · {e.actor_label || ACTORS[e.actor] || e.actor}
            </div>
            {e.reason_code && <div className="note">Reason: {REASONS[e.reason_code] || e.reason_code}</div>}
            {e.note && <div className="note">{e.note}</div>}
            {changes.length > 0 && (
              <div className="changes">
                {changes.map((k) => (
                  <div key={k}>
                    {CONTEXT_FIELDS[k] || k}: {describeValue(k, e.changes[k])}
                  </div>
                ))}
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/**
 * The worker's day in hourly deliveries (one series, so no legend). The hour
 * of the flagged event is drawn darker and labelled. Hover shows the value;
 * the table view lists every hour.
 */
export function ActivityChart({ activity, focusHour, tz }) {
  const [hover, setHover] = useState(null);
  const [asTable, setAsTable] = useState(false);
  const hours = fillHours(activity?.hours);
  if (!hours.length) return <p className="fw-muted fw-small">No deliveries recorded yet today.</p>;

  const W = 520;
  const H = 170;
  const pad = { l: 28, r: 6, t: 18, b: 22 };
  const max = Math.max(5, ...hours.map((h) => h.deliveries));
  const step = Math.ceil(max / 3 / 5) * 5 || 5;
  const top = step * 3;
  const slot = (W - pad.l - pad.r) / hours.length;
  const bw = Math.max(4, slot - 2);
  const y = (v) => pad.t + (H - pad.t - pad.b) * (1 - v / top);

  return (
    <div className="fw-chart">
      <div className="fw-chart-tools">
        <Button variation="link" size="small" label={asTable ? "Show chart" : "Show as table"} onClick={() => setAsTable((v) => !v)} />
      </div>
      {asTable ? (
        <table className="fw-table">
          <caption className="fw-sr">Deliveries per hour</caption>
          <thead>
            <tr>
              <th>Hour</th>
              <th className="r">Deliveries</th>
            </tr>
          </thead>
          <tbody>
            {hours.map((h) => (
              <tr key={h.hour} className={h.hour === focusHour ? "live" : ""}>
                <td>{String(h.hour).padStart(2, "0")}:00{h.hour === focusHour ? " (flagged hour)" : ""}</td>
                <td className="r">{h.deliveries}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Deliveries per hour for ${activity.worker_ref || "the whole area"}. Peak ${Math.max(...hours.map((h) => h.deliveries))}.`}>
          <g className="grid">
            {[0, 1, 2, 3].map((i) => (
              <line key={i} x1={pad.l} x2={W - pad.r} y1={y(step * i)} y2={y(step * i)} />
            ))}
          </g>
          <g className="axis">
            {[0, 1, 2, 3].map((i) => (
              <text key={i} x={pad.l - 6} y={y(step * i) + 4} textAnchor="end">{step * i}</text>
            ))}
            {hours.map((h, i) => (h.hour % 2 === 0 ? (
              <text key={h.hour} x={pad.l + i * slot + slot / 2} y={H - 6} textAnchor="middle">{String(h.hour).padStart(2, "0")}</text>
            ) : null))}
          </g>
          {hours.map((h, i) => {
            const x = pad.l + i * slot + (slot - bw) / 2;
            const yy = y(h.deliveries);
            const hgt = Math.max(0, H - pad.b - yy);
            const r = Math.min(4, bw / 2, hgt);
            const focus = h.hour === focusHour;
            const path = hgt > 0
              ? `M${x},${H - pad.b} V${yy + r} Q${x},${yy} ${x + r},${yy} H${x + bw - r} Q${x + bw},${yy} ${x + bw},${yy + r} V${H - pad.b} Z`
              : "";
            return (
              <g key={h.hour}>
                {path && <path d={path} className={`bar ${focus ? "focus" : ""} ${hover?.hour === h.hour ? "hover" : ""}`} />}
                {focus && (
                  <text className="annot" x={x + bw / 2} y={yy - 5} textAnchor="middle">flag</text>
                )}
                <rect
                  className="hit"
                  x={pad.l + i * slot}
                  y={pad.t}
                  width={slot}
                  height={H - pad.t - pad.b}
                  onMouseEnter={() => setHover({ hour: h.hour, n: h.deliveries, x: ((pad.l + i * slot + slot / 2) / W) * 100, y: (yy / H) * 100 })}
                  onMouseLeave={() => setHover(null)}
                />
              </g>
            );
          })}
        </svg>
      )}
      {hover && !asTable && (
        <div className="fw-tooltip" style={{ left: `${hover.x}%`, top: `${hover.y}%` }}>
          {String(hover.hour).padStart(2, "0")}:00 · {hover.n} deliveries
        </div>
      )}
      {activity.last_sync_at && <p className="fw-small fw-muted" style={{ marginTop: 6 }}>Last sync {formatDateTime(activity.last_sync_at, tz)}</p>}
    </div>
  );
}
