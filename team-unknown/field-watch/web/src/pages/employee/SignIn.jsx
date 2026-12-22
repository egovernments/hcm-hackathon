import { useNavigate, useSearchParams } from "react-router-dom";
import { ErrorState, Loader, Notice } from "../../components/ui.jsx";
import { useDemoUsers, useLogin } from "../../hooks/fieldwatch/index.js";
import { ROLES } from "../../utils/constants.js";
import { LOCAL_SESSION, MOCK_PROFILE, USE_MOCK } from "../../services/http.js";

export default function SignIn() {
  const users = useDemoUsers();
  const login = useLogin();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = params.get("next");
  const target = next && next.startsWith("/") && !next.startsWith("//") ? next : "/";

  const choose = (userId) => login.mutate(userId, { onSuccess: () => navigate(target, { replace: true }) });

  return (
    <div className="fw-signin">
      <div className="intro">
        <h1>FieldWatch</h1>
        <p className="fw-muted">
          Flags that are worth checking in your areas, while the campaign is still running. A flag is a signal for a supervisor to look at, never a verdict on a worker.
        </p>
      </div>
      <Notice tone="info" title="Demo sign-in">
        Pick who you are. There is no password in the demo; in HCM this would be your HCM login and role.
        {next && next !== "/" && " You will go straight back to the page you opened."}
      </Notice>
      {LOCAL_SESSION && (
        <Notice tone="info" title="Sign-in is not built in the engine yet">
          Your choice stays in this browser tab and only labels the screens. The engine shows every area, lets everyone act, and records every step as the shared demo supervisor.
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
      <div className="fw-users">
        {users.data?.map((u) => (
          <button key={u.user_id} type="button" className="fw-user-card" onClick={() => choose(u.user_id)} disabled={login.isPending}>
            <b>{u.display_name}</b>
            <span className="role">{ROLES[u.role]}</span>
            <span className="fw-small fw-muted">{u.areas_label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
