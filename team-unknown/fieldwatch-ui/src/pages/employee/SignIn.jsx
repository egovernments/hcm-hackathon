import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Button, ErrorState, Field, Loader, Notice } from "../../components/ui.jsx";
import { HcmLogo } from "../../components/HcmLogo.jsx";
import { useDemoUsers, useLogin } from "../../hooks/fieldwatch/index.js";
import { ROLES, ROLE_SUMMARY } from "../../utils/constants.js";
import { MOCK_PROFILE, USE_MOCK, sessionEnded } from "../../services/http.js";
import { initials } from "../../utils/format.js";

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

const Eye = ({ off }) => (
  <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
    <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" />
    <circle cx="12" cy="12" r="3" fill="currentColor" />
    {off && <path d="M4 20 20 4" />}
  </svg>
);

function PasswordForm({ login, onSubmit }) {
  const [userId, setUserId] = useState("");
  const [password, setPassword] = useState("");
  const [shown, setShown] = useState(false);
  const submit = (e) => {
    e.preventDefault();
    onSubmit({ userId: userId.trim(), password });
    setPassword("");
    setShown(false);
  };
  return (
    <form className="fw-signin-form" onSubmit={submit}>
      <Field label="User ID" required>
        {(props) => <input {...props} className="fw-input" autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={64} required value={userId} onChange={(e) => setUserId(e.target.value)} />}
      </Field>
      <Field label="Password" required>
        {(props) => (
          <span className="fw-password">
            <input {...props} className="fw-input" type={shown ? "text" : "password"} autoComplete="current-password" autoCapitalize="none" spellCheck={false} maxLength={200} required value={password} onChange={(e) => setPassword(e.target.value)} />
            <button type="button" aria-label={shown ? "Hide password" : "Show password"} onClick={() => setShown(!shown)}><Eye off={shown} /></button>
          </span>
        )}
      </Field>
      <Button variation="primary" type="submit" label={login.isPending ? "Logging in…" : "Login"} disabled={login.isPending} />
      <p className="fw-small fw-muted">Reloading the page logs you out.</p>
    </form>
  );
}

export default function SignIn() {
  const users = useDemoUsers();
  const login = useLogin();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = params.get("next");
  const target = next && next.startsWith("/") && !next.startsWith("//") ? next : "/";

  const signIn = (who) => login.mutate(who, { onSuccess: () => navigate(target, { replace: true }) });

  return (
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
        <h1>{USE_MOCK ? "Choose who you are" : "Login"}</h1>
        <p>
          {USE_MOCK
            ? "There is no password in the demo; in HCM this would be your HCM login and role."
            : "Use your FieldWatch user ID and password. You see the flags in the areas assigned to you."}
          {next && next !== "/" && " You will go straight back to the page you opened."}
        </p>
        {users.isLoading && <Loader label="Loading demo users" />}
        {users.error && <ErrorState error={users.error} onRetry={users.refetch} />}
        {login.error && <Notice tone="error">{login.error.message}</Notice>}
        {sessionEnded() && <Notice tone="warn" title="Your session ended">Log in again to go back to the page you were on. Anything you had not saved is lost.</Notice>}
        {!USE_MOCK && <PasswordForm login={login} onSubmit={signIn} />}
        {USE_MOCK && (
          <div className="fw-users">
            {users.data?.map((u) => (
              <button key={u.userId} type="button" className="fw-user-card" onClick={() => signIn(u.userId)} disabled={login.isPending}>
                <span className="fw-avatar large" aria-hidden="true">{initials(u.displayName)}</span>
                <b>{u.displayName}</b>
                <span className="role">{ROLES[u.role]}</span>
                {u.areasLabel && <span className="areas">{u.areasLabel}</span>}
                <span className="can">{login.isPending && login.variables === u.userId ? "Logging in…" : ROLE_SUMMARY[u.role]}</span>
              </button>
            ))}
          </div>
        )}
        <div className="fw-demo-notes">
          {USE_MOCK && (
            <Notice tone="warn" title={MOCK_PROFILE === "engine" ? "Mock: engine calls" : "Mock API"}>
              {MOCK_PROFILE === "engine"
                ? "This build answers from an in-browser mock of only the engine's own calls, with exactly their fields and a synthetic campaign day. No real data is used."
                : "This build answers from an in-browser mock of the engine with a synthetic campaign day. No real data is used."}
            </Notice>
          )}
        </div>
        <p className="foot">A hackathon prototype for HCM health campaign supervisors.</p>
      </main>
    </div>
  );
}
