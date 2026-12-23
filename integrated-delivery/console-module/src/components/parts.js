import React, { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Button, Card, Dropdown } from "@egovernments/digit-ui-components";
import { useFrame } from "../screen";

export const Section = ({ title, children }) => (
  <Card className="idel-card">
    {title ? <h2 className="idel-h2">{title}</h2> : null}
    {children}
  </Card>
);

export const ProgrammeChip = ({ id }) => {
  const { colour, name } = useFrame();
  return (
    <span className="idel-chip">
      <span className="idel-dot" style={{ background: colour[id] || "var(--muted)" }} />
      {name[id] || id}
    </span>
  );
};

export const Meter = ({ share, reserved }) => (
  <div className="idel-meter">
    <span className={reserved ? "idel-reserved" : undefined} style={{ width: `${Math.round(Math.max(0, Math.min(1, share || 0)) * 100)}%` }} />
  </div>
);

export const EmptyState = ({ text, to, link }) => (
  <div className="idel-empty">
    <p>{text}</p>
    {to ? <Link className="idel-linkbutton" to={to}>{link}</Link> : null}
  </div>
);

/* heads: strings or { label, num, nowrap }. rows: arrays of cells; a row may carry a `key` property. */
export const DataTable = ({ heads, rows, empty = "Nothing yet.", caption }) => {
  if (!rows.length) return <p className="idel-muted">{empty}</p>;
  const cls = (h) => (h.num ? "idel-num" : h.nowrap ? "idel-nowrap" : undefined);
  return (
    <div className="idel-scroll" tabIndex={0} role="region" aria-label={caption || "Table"}>
      <table className="idel-table">
        {caption ? <caption className="idel-sr">{caption}</caption> : null}
        <thead>
          <tr>{heads.map((h, i) => <th key={i} scope="col" className={cls(h)}>{h.label ?? h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r, ri) => (
            <tr key={r.key ?? ri}>{r.map((c, i) => <td key={i} className={cls(heads[i])}>{c}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

/* A DIGIT dropdown with a visible label. options: [{ code, name }]. */
export const Pick = ({ label, options, value, onChange, id }) => (
  <div className="idel-field">
    <span className="idel-label" id={id}>{label}</span>
    <Dropdown
      option={options}
      optionKey="name"
      selected={options.find((o) => o.code === value) || null}
      select={(o) => o && o.code !== value && onChange(o.code)}
      t={(s) => s}
      name={label}
      ariaLabel={label}
      label={label}
      showToolTip={true}
    />
  </div>
);

/* One action from a button: no double sends, the button says it is working, errors are shown.
   `confirm` makes it a two-press button for actions that cannot be undone. */
export const ActionButton = ({ label, working, confirm, onAct, variation = "primary", size = "medium", disabled, className, style }) => {
  const frame = useFrame();
  const [busy, setBusy] = useState(false);
  const [armed, setArmed] = useState(false);
  const timer = useRef(null), alive = useRef(true), running = useRef(false);
  useEffect(() => () => { alive.current = false; clearTimeout(timer.current); }, []);
  const press = async () => {
    if (running.current) return;
    if (confirm && !armed) {
      setArmed(true);
      timer.current = setTimeout(() => alive.current && setArmed(false), 4000);
      return;
    }
    clearTimeout(timer.current);
    running.current = true;
    setArmed(false); setBusy(true);
    try { await onAct(); } catch (err) { frame.showError(err); } finally {
      running.current = false;
      if (alive.current) setBusy(false);
    }
  };
  return (
    <Button
      type="button"
      className={className}
      style={style}
      variation={variation}
      size={size}
      label={busy ? working : armed ? confirm : label}
      isDisabled={busy || disabled}
      aria-busy={busy ? "true" : undefined}
      onClick={press}
    />
  );
};
