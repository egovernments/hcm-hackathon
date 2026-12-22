import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Button, Card, ErrorState, Field, Loader, Notice } from "../../components/ui.jsx";
import { useDemoUsers, useLogin } from "../../hooks/fieldwatch/index.js";
import { ROLES } from "../../utils/constants.js";
import { LOCAL_SESSION, MOCK_PROFILE, USE_MOCK, sessionEnded } from "../../services/http.js";

function PasswordForm({ login, onSubmit }) {
  const [userId, setUserId] = useState("");
  const [password, setPassword] = useState("");
  const submit = (e) => {
    e.preventDefault();
    onSubmit({ userId: userId.trim(), password });
    setPassword("");
  };
  return (
    <Card aria-label="Sign in">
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
    <div className="fw-signin">
      <div className="intro">
        <h1>FieldWatch</h1>
        <p className="fw-muted">
          Flags that are worth checking in your areas, while the campaign is still running. A flag is a signal for a supervisor to look at, never a verdict on a worker.
        </p>
      </div>
      {USE_MOCK && (
        <Notice tone="info" title="Demo sign-in">
          Pick who you are. There is no password in the demo; in HCM this would be your HCM login and role.
          {next && next !== "/" && " You will go straight back to the page you opened."}
        </Notice>
      )}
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
      {users.isLoading && <Loader label="Loading demo users" />}
      {users.error && <ErrorState error={users.error} onRetry={users.refetch} />}
      {login.error && <Notice tone="error">{login.error.message}</Notice>}
      {sessionEnded() && <Notice tone="warn" title="Your session ended">Sign in again to go back to the page you were on. Anything you had not saved is lost.</Notice>}
      {!USE_MOCK && <PasswordForm login={login} onSubmit={signIn} />}
      <div className="fw-users">
        {users.data?.map((u) => (
          <button key={u.user_id} type="button" className="fw-user-card" onClick={() => signIn(u.user_id)} disabled={login.isPending}>
            <b>{u.display_name}</b>
            <span className="role">{ROLES[u.role]}</span>
            <span className="fw-small fw-muted">{u.areas_label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
