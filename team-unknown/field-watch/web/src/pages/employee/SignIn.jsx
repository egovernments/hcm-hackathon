import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Button, Card, ErrorState, Field, Loader, Notice } from "../../components/ui.jsx";
import { Logo } from "../../components/Shell.jsx";
import { useDemoUsers, useLogin } from "../../hooks/fieldwatch/index.js";
import { ROLES, ROLE_SUMMARY } from "../../utils/constants.js";
import { LOCAL_SESSION, MOCK_PROFILE, USE_MOCK, sessionEnded } from "../../services/http.js";
import { initials } from "../../utils/format.js";

/** The three promises the dashboard keeps (requirements doc, guardrails). */
const PROMISES = [
  { mark: "!", title: "Worth checking, never a verdict", text: "A flag is a signal for a supervisor to look at. Every card gives a possible innocent reason." },
  { mark: "§", title: "Fixed rules decide", text: "Rules raise flags; AI only writes summaries. A person approves every threshold change." },
  { mark: "✓", title: "Every step is recorded", text: "Who did what, when and why stays on the flag's audit trail." },
];

function PasswordForm({ login, onSubmit }) {
  const [userId, setUserId] = useState("");
  const [password, setPassword] = useState("");
  const submit = (e) => {
    e.preventDefault();
    onSubmit({ userId: userId.trim(), password });
    setPassword("");
  };
  return (
    <Card className="fw-signin-form" aria-label="Sign in">
      <form onSubmit={submit}>
        <Field label="User ID">
          {(props) => <input {...props} className="fw-input" autoComplete="username" maxLength={64} required value={userId} onChange={(e) => setUserId(e.target.value)} />}
        </Field>
        <Field label="Password">
          {(props) => <input {...props} className="fw-input" type="password" autoComplete="current-password" maxLength={200} required value={password} onChange={(e) => setPassword(e.target.value)} />}
        </Field>
        <Button variation="primary" type="submit" label={login.isPending ? "Signing in…" : "Sign in"} disabled={login.isPending} />
        <p className="fw-small fw-muted">Reloading the page signs you out.</p>
      </form>
    </Card>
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
      <aside className="fw-signin-hero">
        <span className="fw-brand">
          <Logo size={34} />
          <b>FieldWatch</b>
        </span>
        <h1>Flags worth checking, while the campaign is still running</h1>
        <p>Field activity is checked against fixed rules as it syncs. Supervisors see what needs a look in their areas and follow each flag to closure.</p>
        <ul className="fw-promises">
          {PROMISES.map((p) => (
            <li key={p.title}>
              <span aria-hidden="true">{p.mark}</span>
              <span>
                <b>{p.title}</b>
                <small>{p.text}</small>
              </span>
            </li>
          ))}
        </ul>
        <p className="foot">A hackathon prototype for HCM health campaign supervisors.</p>
      </aside>
      <main className="fw-signin-main">
        <h2>{USE_MOCK ? "Choose who you are" : "Sign in"}</h2>
        <p>
          {USE_MOCK
            ? "There is no password in the demo; in HCM this would be your HCM login and role."
            : "Use your FieldWatch user ID and password. You see the flags in the areas assigned to you."}
          {next && next !== "/" && " You will go straight back to the page you opened."}
        </p>
        {users.isLoading && <Loader label="Loading demo users" />}
        {users.error && <ErrorState error={users.error} onRetry={users.refetch} />}
        {login.error && <Notice tone="error">{login.error.message}</Notice>}
        {sessionEnded() && <Notice tone="warn" title="Your session ended">Sign in again to go back to the page you were on. Anything you had not saved is lost.</Notice>}
        {!USE_MOCK && <PasswordForm login={login} onSubmit={signIn} />}
        {USE_MOCK && (
          <div className="fw-users">
            {users.data?.map((u) => (
              <button key={u.user_id} type="button" className="fw-user-card" onClick={() => signIn(u.user_id)} disabled={login.isPending}>
                <span className="fw-avatar large" aria-hidden="true">{initials(u.display_name)}</span>
                <b>{u.display_name}</b>
                <span className="role">{ROLES[u.role]}</span>
                {u.areas_label && <span className="areas">{u.areas_label}</span>}
                {ROLE_SUMMARY[u.role] && <span className="can">{ROLE_SUMMARY[u.role]}</span>}
                <span className="go" aria-hidden="true">{login.isPending && login.variables === u.user_id ? "Signing in…" : "Continue →"}</span>
              </button>
            ))}
          </div>
        )}
        <div className="fw-demo-notes">
          {LOCAL_SESSION && (
            <Notice tone="info" title="This mock has no access by area">
              Your choice stays in this browser tab and only labels the screens. This mock shows every area, lets everyone act, and records every step as the demo supervisor.
            </Notice>
          )}
          {USE_MOCK && (
            <Notice tone="warn" title={MOCK_PROFILE === "engine" ? "Mock: engine today" : "Mock API"}>
              {MOCK_PROFILE === "engine"
                ? "This build answers from an in-browser mock of only what the engine has built so far, with a synthetic campaign day. No real data is used."
                : "This build answers from an in-browser mock of the engine with a synthetic campaign day. No real data is used."}
            </Notice>
          )}
        </div>
      </main>
    </div>
  );
}
