import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Button, ErrorState, Field, Loader, Notice } from "../../components/ui.jsx";
import { EntryPage, PasswordField } from "../../components/EntryPage.jsx";
import { useDemoUsers, useLogin } from "../../hooks/fieldwatch/index.js";
import { ROLES, ROLE_SUMMARY } from "../../utils/constants.js";
import { MOCK_PROFILE, USE_MOCK, sessionEnded } from "../../services/http.js";
import { canReviewCampaign } from "../../utils/campaignReview.js";
import { initials } from "../../utils/format.js";

function PasswordForm({ login, onSubmit }) {
  const [userId, setUserId] = useState("");
  const [password, setPassword] = useState("");
  const submit = (e) => {
    e.preventDefault();
    onSubmit({ userId: userId.trim(), password });
    setPassword("");
  };
  return (
    <form className="fw-signin-form" onSubmit={submit}>
      <Field label="User ID" required>
        {(props) => <input {...props} className="fw-input" autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={64} required value={userId} onChange={(e) => setUserId(e.target.value)} />}
      </Field>
      <PasswordField value={password} onChange={setPassword} />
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

  // A campaign manager can have several campaigns, so they choose one first.
  const signIn = (who) => login.mutate(who, {
    onSuccess: (me) => (canReviewCampaign(me) ? navigate("/campaigns", { replace: true, state: { login: true, next: target } }) : navigate(target, { replace: true })),
  });

  return (
    <EntryPage>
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
    </EntryPage>
  );
}
