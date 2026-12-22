import { useState } from "react";
import { signIn } from "../api.js";

const DEMO_WORKERS = [
  ["worker-a", "Asha", "Amani"], ["worker-b", "Brian", "Baraka"], ["worker-c", "Chipo", "Chanza"],
  ["worker-d", "Daudi", "Dunga"], ["worker-e", "Esther", "Elimu"], ["worker-ab", "Farida", "Amani and Baraka"],
  ["worker-all", "Grace", "All five boundaries"],
];

export default function SignIn({ onSignedIn }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function start(name, secret) {
    setBusy(true); setError(null);
    try { onSignedIn(await signIn(name, secret)); } catch (problem) { setError(problem.message); setBusy(false); }
  }

  return (
    <div className="signin">
      <main className="signin-card">
        <h1>Sign in to your campaign</h1>
        <p className="muted">You will see the tasks planned for your boundary.</p>
        <form onSubmit={(event) => { event.preventDefault(); start(username.trim(), password); }}>
          <label>User name<input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoCapitalize="none" required /></label>
          <label>Password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required /></label>
          {error && <p className="field-error" role="alert">{error}</p>}
          <button className="button primary" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
        </form>
        {__DEMO__ && (
          <section className="demo-users" aria-labelledby="demo-users">
            <h2 id="demo-users">Demo workers</h2>
            <ul>
              {DEMO_WORKERS.map(([user, name, village]) => (
                <li key={user}><button type="button" disabled={busy} onClick={() => start(user, "demo")}><strong>{name}</strong><span>{village}</span></button></li>
              ))}
            </ul>
          </section>
        )}
      </main>
    </div>
  );
}
