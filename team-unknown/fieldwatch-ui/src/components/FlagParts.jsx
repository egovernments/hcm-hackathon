import { useLayoutEffect, useState } from "react";
import { ACTORS, CONTEXT_FIELDS, REASONS, STATUS, TRAIL_ACTION, CONTACT, ACTION_TYPES, EVIDENCE_LABELS } from "../utils/constants.js";
import { fillHours, formatDateTime, formatEvidence, formatDate, formatNumber, plural, safeEvidence } from "../utils/format.js";
import { Button } from "./ui.jsx";

const LABEL_ORDER = Object.keys(EVIDENCE_LABELS);
const place = (key) => (LABEL_ORDER.includes(key) ? LABEL_ORDER.indexOf(key) : LABEL_ORDER.length); // unknown keys last

/** Stock numbers that are zero, as the end of "No stock …". */
const NO_STOCK = {
  in_transit: "is waiting to be accepted",
  rejected: "was refused by the worker",
  return_unconfirmed: "is in a return the store has not confirmed",
};
const orList = (words) => (words.length < 3 ? words.join(" or ") : `${words.slice(0, -1).join(", ")}, or ${words.at(-1)}`);

/** Answers that tell the reader nothing: an empty value, or a "No" that is only worth saying as a "Yes". */
const saysNothing = (key, value, evidence) => value == null || value === "" || (Array.isArray(value) && !value.length)
  || (value === false && (key === "never_issued" || (key === "in_transit_covers_gap" && !evidence.in_transit)));

/**
 * Everything else the rule looked at, in a fixed order: the engine sends it in any order. Stock numbers
 * that are zero share one sentence. What the comparison at the top shows (`above`, a set of keys) is not repeated, and
 * the product's id is left out: it says nothing to a supervisor.
 */
export function Evidence({ evidence, tz, above = new Set() }) {
  const { shown, hidden } = safeEvidence(evidence);
  const rest = shown.filter(([key]) => key !== "product" && !above.has(key)).sort(([a], [b]) => place(a) - place(b));
  const isNoStock = ([key, value]) => value === 0 && Object.hasOwn(NO_STOCK, key);
  const noStock = rest.filter(isNoStock).map(([key]) => NO_STOCK[key]);
  const rows = rest.filter((entry) => !isNoStock(entry) && !saysNothing(...entry, evidence));
  return (
    <>
      {rows.length > 0 && (
        <dl className="fw-facts">
          {rows.map(([key, value]) => {
            const { label, text } = formatEvidence(key, value, tz);
            return (
              <div key={key}>
                <dt>{label}</dt>
                <dd className="fw-num">{text}</dd>
              </div>
            );
          })}
        </dl>
      )}
      {noStock.length > 0 && <p className="fw-small fw-muted">No stock {orList(noStock)}.</p>}
      {hidden > 0 && <p className="fw-muted fw-small">{plural(hidden, "item")} not shown, because of possible private data.</p>}
      {!shown.length && !hidden && <p className="fw-muted fw-small">No evidence recorded.</p>}
      {shown.length > 0 && !rest.length && <p className="fw-muted fw-small">Only the numbers at the top of the page.</p>}
    </>
  );
}

const MOVES = new Set(["START_REVIEW", "CONFIRM", "RECORD_ACTION", "CLOSE", "DISMISS"]);

/** A note kept on the flag, in words. */
export function noteText(key, value) {
  if (key === "contact_made") return CONTACT[value] || value;
  if (key === "action_type") return ACTION_TYPES[value] || value;
  if (key === "action_due") return formatDate(value);
  if (key === "linked_flag_ids") return value.map((id) => `#${id}`).join(", ") || "none";
  return value;
}

/**
 * The audit trail, newest first; the older part waits behind a button. A step's name says where the flag
 * went, so its statuses are not repeated.
 * `changes` holds the context fields a step set, with their new values.
 */
export function Trail({ trail = [], tz, limit = 6 }) {
  const [all, setAll] = useState(false);
  const newest = [...trail].reverse();
  const items = all ? newest : newest.slice(0, limit);
  return (
    <>
    <ol className="fw-trail">
      {items.map((e, i) => {
        const cls = MOVES.has(e.action) ? "move" : e.action === "EMAIL_FAILED" ? "failed" : ["EMAIL_SENT", "ESCALATED", "PENALIZED"].includes(e.action) ? "alert" : "";
        const step = !MOVES.has(e.action) && e.fromStatus && e.toStatus && e.fromStatus !== e.toStatus ? ` · ${STATUS[e.fromStatus]?.label} → ${STATUS[e.toStatus]?.label}` : "";
        const changes = e.changes ? Object.keys(e.changes) : [];
        return (
          <li key={`${e.at}-${newest.length - i}`} className={`${cls} ${i === 0 ? "latest" : ""}`}>
            <div className="head">
              <span className="what">
                {TRAIL_ACTION[e.action] || e.action}
                {step && <span className="step">{step}</span>}
              </span>{" "}
              <span className="when">{formatDateTime(e.at, tz)}</span>
            </div>
            <div className="who">by {e.actorLabel || ACTORS[e.actor] || e.actor}</div>
            {e.reasonCode && <div className="note">Reason: {REASONS[e.reasonCode] || e.reasonCode}</div>}
            {e.comments && <div className="note">{e.comments}</div>}
            {changes.length > 0 && (
              <div className="changes">
                {changes.map((k) => (
                  <div key={k}>
                    {CONTEXT_FIELDS[k] || k}: {e.changes[k] == null || e.changes[k] === "" ? "cleared" : noteText(k, e.changes[k])}
                  </div>
                ))}
              </div>
            )}
          </li>
        );
      })}
    </ol>
    {newest.length > limit && (
      <button type="button" className="fw-trail-more" aria-expanded={all} onClick={() => setAll((v) => !v)}>
        {all ? "Show less" : `Show ${newest.length - limit} earlier`}
        <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2 4l4 4 4-4" /></svg>
      </button>
    )}
    </>
  );
}

/** The width of an element in pixels, kept up to date: [ref, width]. `initial` until it is measured. */
function useWidth(initial) {
  const [el, ref] = useState(null);
  const [width, setWidth] = useState(initial);
  useLayoutEffect(() => {
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    const measure = () => { if (el.clientWidth) setWidth(el.clientWidth); };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [el]);
  return [ref, width];
}

const clock = (hour) => `${String(hour).padStart(2, "0")}:00`;

/**
 * The worker's day in hourly deliveries. Each bar stands between the start and
 * the end of its hour, so the times are under the edges of the bars. The hour
 * of the flagged event is drawn darker and labelled. Grey behind the bars, with a line on top, is what is
 * usual for other workers nearby, when the engine sends it; only then is there a legend.
 * Hover shows the values; the table view lists every hour. It is drawn at the
 * width it has on the page, so its text keeps the size the styles give it.
 */
export function ActivityChart({ activity, focusHour, tz }) {
  const [hover, setHover] = useState(null);
  const [asTable, setAsTable] = useState(false);
  const [box, W] = useWidth(520);
  const hours = fillHours(activity?.hours);
  const usualAt = new Map((activity?.usualHours || []).map((h) => [h.hour, h.deliveries]));
  const hasUsual = usualAt.size > 0;
  const usual = (hour) => usualAt.get(hour) ?? 0;
  if (!hours.length) return <p className="fw-muted fw-small">No deliveries recorded yet today.</p>;

  const H = 220;
  const pad = { l: 34, r: 20, t: 20, b: 28 };
  const max = Math.max(5, ...hours.map((h) => Math.max(h.deliveries, usual(h.hour))));
  const step = Math.ceil(max / 3 / 5) * 5 || 5;
  const top = step * 3;
  const slot = (W - pad.l - pad.r) / hours.length;
  const bw = Math.max(4, slot - 2);
  // As many times as fit side by side, always with the start of the flagged hour.
  const every = Math.ceil(46 / slot);
  const from = Math.max(0, hours.findIndex((h) => h.hour === focusHour)) % every;
  const ticks = [...hours.map((h) => h.hour), hours.at(-1).hour + 1].map((hour, i) => ({ hour, i })).filter(({ i }) => i % every === from);
  const y = (v) => pad.t + (H - pad.t - pad.b) * (1 - v / top);

  return (
    <div className="fw-chart" ref={box}>
      <p className="fw-small fw-muted">
        Deliveries per hour.
        {focusHour == null && " The flag is about the whole day."}
        {hours.some((h) => h.hour === focusHour && h.deliveries > 0) && " The darker bar is the hour of the flag."}
        {hours.some((h) => !h.deliveries) && ` An hour without a blue bar had no deliveries from this ${activity.workerRef ? "worker" : "area"}.`}
      </p>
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
              {hasUsual && <th className="r">Usual nearby</th>}
            </tr>
          </thead>
          <tbody>
            {hours.map((h) => (
              <tr key={h.hour} className={h.hour === focusHour ? "live" : ""}>
                <td>{clock(h.hour)}{h.hour === focusHour ? " (flagged hour)" : ""}</td>
                <td className="r">{h.deliveries}</td>
                {hasUsual && <td className="r">{usual(h.hour)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Deliveries per hour for ${activity.workerRef || "the whole area"}. Peak ${Math.max(...hours.map((h) => h.deliveries))}.`}>
          <g className="grid">
            {[0, 1, 2, 3].map((i) => (
              <line key={i} x1={pad.l} x2={W - pad.r} y1={y(step * i)} y2={y(step * i)} />
            ))}
          </g>
          <g className="axis">
            {[0, 1, 2, 3].map((i) => (
              <text key={i} x={pad.l - 6} y={y(step * i) + 4} textAnchor="end">{step * i}</text>
            ))}
            {ticks.map(({ hour, i }) => (
              <g key={hour} className="time">
                <line x1={pad.l + i * slot} x2={pad.l + i * slot} y1={H - pad.b} y2={H - pad.b + 5} />
                <text x={pad.l + i * slot} y={H - 6} textAnchor="middle">{clock(hour)}</text>
              </g>
            ))}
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
                {usual(h.hour) > 0 && <rect className="usual-fill" x={pad.l + i * slot} width={slot} y={y(usual(h.hour))} height={H - pad.b - y(usual(h.hour))} />}
                {path && <path d={path} className={`bar ${focus ? "focus" : ""} ${hover?.hour === h.hour ? "hover" : ""}`} />}
                {usual(h.hour) > 0 && ["halo", "usual"].map((cls) => (
                  <line key={cls} className={cls} x1={pad.l + i * slot} x2={pad.l + (i + 1) * slot} y1={y(usual(h.hour))} y2={y(usual(h.hour))} />
                ))}
                {focus && (
                  <text className="annot" x={x + bw / 2} y={Math.min(yy, hasUsual ? y(usual(h.hour)) : yy) - 5} textAnchor="middle">flag</text>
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
      {hasUsual && !asTable && (
        <ul className="fw-chart-key">
          <li><span className="key bar" aria-hidden="true" />{activity.workerRef ? "This worker" : "This area"}</li>
          <li><span className="key usual" aria-hidden="true" />Usual for other workers nearby</li>
        </ul>
      )}
      {hover && !asTable && (
        <div className="fw-tooltip" style={{ left: `${hover.x}%`, top: `${hover.y}%` }}>
          {clock(hover.hour)} to {clock(hover.hour + 1)} · {hover.n} {hover.n === 1 ? "delivery" : "deliveries"}{hasUsual && `, usual nearby ${usual(hover.hour)}`}
        </div>
      )}
      {activity.lastSyncAt && <p className="fw-small fw-muted fw-mt">Last sync {formatDateTime(activity.lastSyncAt, tz)}</p>}
    </div>
  );
}
