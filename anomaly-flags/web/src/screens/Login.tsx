import { useEffect, useState, type FormEvent } from "react";
import { ApiError, api } from "../api/client";
import type { LoginOption } from "../api/types";
import { ErrorNote, Logo, Spinner, useAction } from "../components/ui";
import { useSession } from "../session";

export function Login() {
  const { signIn, notice } = useSession();
  const [options, setOptions] = useState<LoginOption[] | null>(null);
  const [userId, setUserId] = useState("");
  const [pin, setPin] = useState("");
  const action = useAction();

  useEffect(() => {
    let alive = true;
    api
      .loginOptions()
      .then((list) => {
        if (!alive) return;
        setOptions(Array.isArray(list) ? list : []);
        if (Array.isArray(list) && list[0]) setUserId(list[0].id);
      })
      .catch(() => alive && setOptions([]));
    return () => {
      alive = false;
    };
  }, []);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void action.run(() => signIn(userId.trim(), pin));
  };
  const wait = action.error instanceof ApiError && action.error.status === 429 ? action.error.retryAfter : null;

  return (
    <div className="loginpage">
      <form className="c pad login rise" onSubmit={submit} aria-label="Sign in">
        <div className="row tight">
          <Logo size={36} />
          <h1 className="flush login-title">Niramaya</h1>
        </div>
        <p className="muted">
          Field activity and anomaly flags. Supervisors see only their own team; the campaign manager sees everything
          and edits rules.
        </p>
        {notice && (
          <p className="note info" role="status">
            {notice}
          </p>
        )}
        {options === null ? (
          <Spinner label="Getting ready…" />
        ) : (
          <>
            <label className="f">
              User
              {options.length ? (
                <select className="i" value={userId} onChange={(e) => setUserId(e.target.value)}>
                  {options.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name} ({o.role})
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  className="i"
                  value={userId}
                  onChange={(e) => setUserId(e.target.value)}
                  autoComplete="username"
                  placeholder="For example S-1"
                  required
                />
              )}
            </label>
            <label className="f">
              PIN
              <input
                className="i"
                type="password"
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                autoComplete="current-password"
                required
              />
            </label>
            {wait ? (
              <p className="note err" role="alert">
                Too many attempts. Wait {wait} seconds and try again.
              </p>
            ) : (
              <ErrorNote error={action.error} />
            )}
            <button className="b block" disabled={action.busy || !userId.trim() || !pin}>
              {action.busy ? "Signing in…" : "Sign in"}
            </button>
          </>
        )}
      </form>
    </div>
  );
}
