// The page around the login and the choice of a campaign: a picture side, and a panel with the HCM logo.

import { useEffect, useState } from "react";
import { HcmLogo } from "./HcmLogo.jsx";
import { Field } from "./ui.jsx";

/* --focus is how far down each picture its flagged spot is: on a phone the banner shows that part. */

/** Areas on a map with field activity in them, and one spot worth checking. */
const AreaMap = () => (
  <svg className="map" style={{ "--focus": 0.41 }} viewBox="0 0 800 900" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <g className="areas">
      <path d="M-20-20H290L330 150 210 290-20 240Z" />
      <path d="M290-20H600L570 170 430 230 330 150Z" />
      <path d="M600-20H820V260L690 310 570 170Z" />
      <path d="M-20 240 210 290 260 470 120 590-20 540Z" />
      <path className="lit" d="M210 290 330 150 430 230 570 170 690 310 600 480 420 540 260 470Z" />
      <path d="M690 310 820 260V640L660 640 600 480Z" />
      <path d="M-20 540 120 590 260 470 420 540 400 920H-20Z" />
      <path d="M420 540 600 480 660 640 820 640V920H400Z" />
    </g>
    <path className="route" d="M95 120 190 190 300 330 385 300 470 370 640 430 720 520" />
    <g className="visits">
      {[[95, 120], [190, 190], [300, 330], [385, 300], [640, 430], [720, 520], [410, 90], [500, 130], [690, 110], [745, 200], [80, 380], [150, 470], [330, 440], [560, 260]].map(([x, y]) => <circle key={`${x}-${y}`} cx={x} cy={y} r="7" />)}
    </g>
    <g className="flagged">
      <circle className="ring" cx="470" cy="370" r="46" />
      <circle className="ring" cx="470" cy="370" r="27" />
      <circle cx="470" cy="370" r="12" />
    </g>
  </svg>
);

/** Counts against a fixed limit: only the one above it is marked. */
const LimitChart = () => (
  <svg className="map" style={{ "--focus": 0.25 }} viewBox="0 0 800 900" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <g className="grid">
      {[130, 210, 290, 370, 450].map((y) => <path key={y} d={`M-400 ${y}H1200`} />)}
    </g>
    <g className="bars">
      {[[130, 150], [220, 215], [310, 120], [400, 240], [580, 180], [670, 205]].map(([x, h]) => <rect key={x} x={x} y={530 - h} width="54" height={h} rx="6" />)}
    </g>
    <g className="flagged">
      <circle className="ring" cx="517" cy="160" r="72" />
      <circle className="ring" cx="517" cy="160" r="50" />
      <rect x="490" y="150" width="54" height="380" rx="6" />
    </g>
    <path className="base" d="M90 530H764" />
    <path className="limit" d="M90 260H764" />
  </svg>
);

/** A flag's record: each step ticked in order, the last one still open. */
const StepTrail = () => (
  <svg className="map" style={{ "--focus": 0.567 }} viewBox="0 0 800 900" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <path className="route" d="M190 110V510" />
    {[[110, 250, 330], [210, 190, 380], [310, 280, 300], [410, 210, 350]].map(([y, a, b]) => (
      <g key={y}>
        <rect className="card" x="250" y={y - 38} width="430" height="76" rx="10" />
        <rect className="line strong" x="274" y={y - 18} width={a} height="10" rx="5" />
        <rect className="line" x="274" y={y + 8} width={b} height="8" rx="4" />
        <circle className="step" cx="190" cy={y} r="22" />
        <path className="tick" d={`M180 ${y}l7 8 14-16`} />
      </g>
    ))}
    <g className="flagged">
      <circle className="ring" cx="190" cy="510" r="38" />
      <circle className="ring" cx="190" cy="510" r="24" />
      <circle cx="190" cy="510" r="11" />
    </g>
    <rect className="card open" x="250" y="472" width="430" height="76" rx="10" />
  </svg>
);

/** The three promises the dashboard keeps (requirements doc, guardrails), each with its picture. */
const PROMISES = [
  { Picture: AreaMap, title: "Worth checking, never a verdict", text: "A flag is a signal for a supervisor to look at. Every card gives a possible innocent reason." },
  { Picture: LimitChart, title: "Fixed rules decide", text: "Rules raise flags; AI only writes summaries. A person approves every threshold change." },
  { Picture: StepTrail, title: "Every step is recorded", text: "Who did what, when and why stays on the flag's audit trail." },
];

/** The picture side. The slides move only when someone asks. */
function Story() {
  const [at, setAt] = useState(0);
  const go = (step) => setAt((i) => (i + step + PROMISES.length) % PROMISES.length);
  const { Picture, title, text } = PROMISES[at];
  return (
    <section className="fw-signin-story" aria-label="About FieldWatch">
      <Picture />
      <div className="slide" aria-live="polite">
        <h2>{title}</h2>
        <p>{text}</p>
      </div>
      <div className="controls">
        <button type="button" aria-label="Previous" onClick={() => go(-1)}>‹</button>
        {PROMISES.map((p, i) => (
          <button key={p.title} type="button" className="dot" aria-label={p.title} aria-current={i === at || undefined} onClick={() => setAt(i)} />
        ))}
        <button type="button" aria-label="Next" onClick={() => go(1)}>›</button>
      </div>
    </section>
  );
}

export const EntryPage = ({ children }) => (
  <div className="fw-signin-page">
    <Story />
    <main className="fw-signin-main">
      <div className="brand">
        <HcmLogo height={36} />
        <span className="product">
          <b>FieldWatch</b>
          <small>Health Campaign Management</small>
        </span>
      </div>
      {children}
      <p className="foot">A hackathon prototype for HCM health campaign supervisors.</p>
    </main>
  </div>
);

const Eye = ({ off }) => (
  <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
    <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" />
    <circle cx="12" cy="12" r="3" fill="currentColor" />
    {off && <path d="M4 20 20 4" />}
  </svg>
);

/** The password, hidden until someone asks to see it, and hidden again once the form has sent and emptied it. */
export function PasswordField({ value, onChange }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!value) setShown(false);
  }, [value]);
  return (
    <Field label="Password" required>
      {(props) => (
        <span className="fw-password">
          <input {...props} className="fw-input" type={shown ? "text" : "password"} autoComplete="current-password" autoCapitalize="none" spellCheck={false} maxLength={200} required value={value} onChange={(e) => onChange(e.target.value)} />
          <button type="button" aria-label={shown ? "Hide password" : "Show password"} onClick={() => setShown(!shown)}><Eye off={shown} /></button>
        </span>
      )}
    </Field>
  );
}
