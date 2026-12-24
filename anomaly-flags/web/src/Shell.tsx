import { useState, type ReactNode } from "react";
import { api } from "./api/client";
import { Chip, ErrorNote, Logo, useAction } from "./components/ui";
import { dayNow } from "./lib/filters";
import { clock } from "./lib/format";
import { useLive } from "./live";
import { NAV, hrefFor, type Page } from "./route";
import { useSession } from "./session";

const SPEEDS = [
  { v: 0, t: "Paused" },
  { v: 60, t: "60×" },
  { v: 150, t: "150×" },
  { v: 600, t: "600×" },
  { v: 1800, t: "1800×" },
];

function ReplayControls() {
  const { state, refresh } = useLive();
  const action = useAction();
  const [confirming, setConfirming] = useState(false);
  if (!state) return null;
  const nearest = SPEEDS.reduce((a, b) => (Math.abs(b.v - state.speed) < Math.abs(a.v - state.speed) ? b : a));
  return (
    <div className="row tight">
      <label className="inline small">
        <span className="muted">Replay speed</span>
        <select
          className="i compact"
          value={nearest.v}
          disabled={action.busy}
          onChange={(e) => void action.run(async () => (await api.replay("speed", Number(e.target.value)), refresh()))}
        >
          {SPEEDS.map((s) => (
            <option key={s.v} value={s.v}>
              {s.t}
            </option>
          ))}
        </select>
      </label>
      {state.demo_reset &&
        (confirming ? (
          <span className="row tight">
            <span className="small">Replace everything with the synthetic day?</span>
            <button
              className="s small-btn danger"
              disabled={action.busy}
              onClick={() =>
                void action.run(async () => {
                  await api.replay("reset");
                  setConfirming(false);
                  await refresh();
                })
              }
            >
              Yes, reset
            </button>
            <button className="q" onClick={() => setConfirming(false)}>
              Cancel
            </button>
          </span>
        ) : (
          <button className="s small-btn" onClick={() => setConfirming(true)}>
            Reset day
          </button>
        ))}
      {action.error ? <ErrorNote error={action.error} /> : null}
    </div>
  );
}

export function Shell({ page, flagOpen, children }: { page: Page; flagOpen: boolean; children: ReactNode }) {
  const { state, offline, refresh } = useLive();
  const { user, signOut } = useSession();
  const [seen, setSeen] = useState<number | null>(null);
  if (state && !offline && seen !== state.sim_now) setSeen(state.sim_now);
  const synthetic = state?.data_class === "synthetic";

  return (
    <div className={`app ${flagOpen ? "flag-open" : ""}`}>
      <a
        className="skip"
        href="#main"
        onClick={(e) => {
          e.preventDefault(); // the address after # is the page, so it must not change
          document.getElementById("main")?.focus();
        }}
      >
        Skip to content
      </a>
      <header className="top">
        <div className="bar">
          <span className="brand">
            <Logo /> Niramaya
          </span>
          <nav aria-label="Sections">
            {NAV[user?.role ?? "supervisor"].map((p) => (
              <a
                key={p.page}
                href={hrefFor({ page: p.page, flag: null })}
                aria-current={p.page === page ? "page" : undefined}
              >
                {p.label}
              </a>
            ))}
          </nav>
          <div className="about">
            {state && synthetic && page !== "campaigns" && (
              <Chip title="This campaign day is simulated. No real worker or family is shown.">Simulated</Chip>
            )}
            {state && !synthetic && page !== "campaigns" && (
              <Chip tone="blue" title="Where the data on this screen comes from">
                {state.data_class ? `Data: ${state.data_class}` : "Data source unknown"}
              </Chip>
            )}
            {state && page !== "campaigns" && (
              <span className="campaign">
                {state.campaign.replace(/ \(synthetic\)$/, "")} <b aria-label="Campaign time">{clock(dayNow(state))}</b>
                {state.finished ? " day complete" : state.speed === 0 ? " paused" : ""}
              </span>
            )}
            <span className="who">
              <b>{user?.name}</b>
            </span>
            <button className="q" onClick={() => void signOut()}>
              Sign out
            </button>
          </div>
        </div>
        {user?.role === "manager" && state && page !== "campaigns" && (
          <div className="subbar">
            <ReplayControls />
          </div>
        )}
        {offline && (
          <div className="banner" role="status">
            <span>
              <b>Lost contact with the engine.</b> You are looking at the information from {clock(seen)}. Trying again
              on its own; you can keep reading.
            </span>
            <button className="s" onClick={() => void refresh()}>
              Try now
            </button>
          </div>
        )}
      </header>
      <main id="main" tabIndex={-1}>
        {children}
      </main>
      <footer className="foot">
        Flags are signals to check, not findings against a worker. Nothing here changes a worker&apos;s pay, status or
        record automatically.
      </footer>
    </div>
  );
}
