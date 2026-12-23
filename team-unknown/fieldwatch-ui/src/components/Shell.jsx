import { createContext, useContext, useEffect, useRef, useState } from "react";
import { Navigate, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { Button, Modal, Notice, useToast } from "./ui.jsx";
import { useHealth, useLiveUpdates, useLogout, useMe, useReplay, useReplayControl } from "../hooks/fieldwatch/index.js";
import { API_MODE } from "../services/http.js";
import { LEVELS, ROLES, SPEEDS } from "../utils/constants.js";
import { formatDate, formatTime, initials } from "../utils/format.js";
import { canReviewCampaign } from "../utils/campaignReview.js";

const SessionContext = createContext(null);

/** The signed-in user, the campaign time zone and the campaign. */
export const useSession = () => useContext(SessionContext);

function ReplayBar({ tz }) {
  const { data } = useReplay();
  const control = useReplayControl();
  const toast = useToast();
  const [confirmReset, setConfirmReset] = useState(false);
  if (!data) return null;
  const running = data.state === "RUNNING";
  const done = Math.max(0, Math.min(1, (data.now - data.dayStart) / (data.dayEnd - data.dayStart)));
  const send = (command, speed) =>
    control.mutate({ command, speed }, { onError: (e) => toast(e.message, "error") });
  return (
    <div className="fw-replay" role="region" aria-label="Replay controls (demo admin)">
      <div className="fw-replay-clock">
        <span className="fw-muted">Campaign time</span>
        <span className="clock fw-num" aria-live="off">{formatTime(data.now, tz)}</span>
        <span className={`fw-state ${data.state}`}>{STATE_LABEL[data.state] || data.state}</span>
      </div>
      <div className="fw-replay-controls">
        <Button
          size="small"
          variation={running ? "secondary" : "primary"}
          label={running ? "Pause" : data.state === "FINISHED" ? "Day over" : "Play"}
          disabled={data.state === "FINISHED" || control.isPending}
          onClick={() => send(running ? "PAUSE" : "START")}
        />
        <label className="fw-small" htmlFor="fw-speed">Speed</label>
        <select id="fw-speed" value={data.speed} onChange={(e) => send("SPEED", Number(e.target.value))}>
          {SPEEDS.map((s) => (
            <option key={s.value} value={s.value}>{s.label}</option>
          ))}
        </select>
      </div>
      <div className="fw-replay-progress">
        <div className="track" role="progressbar" aria-label="Day replayed" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(done * 100)}>
          <span style={{ width: `${done * 100}%` }} />
        </div>
        <span className="fw-tiny fw-muted fw-num">
          {data.eventsReleased?.toLocaleString("en-GB")} of {data.eventsTotal?.toLocaleString("en-GB")} records replayed
        </span>
      </div>
      <Button size="small" label="Reset day" onClick={() => setConfirmReset(true)} />
      {confirmReset && (
        <Modal
          title="Reset the replay?"
          description="The clock goes back to the start of the day. Every flag and every step taken since is cleared, for everyone using this engine."
          onClose={() => setConfirmReset(false)}
          footer={
            <>
              <Button label="Keep the day" onClick={() => setConfirmReset(false)} />
              <Button
                variation="primary"
                label="Reset to the start"
                onClick={() => {
                  send("RESET");
                  setConfirmReset(false);
                }}
              />
            </>
          }
        >
          <p>Use this to run the demo again from the start.</p>
        </Modal>
      )}
    </div>
  );
}

const STATE_LABEL = { RUNNING: "Playing", PAUSED: "Paused", FINISHED: "Day over" };

const MODE_PILL = {
  mock: { label: "Mock API", title: "Answers come from the in-browser mock of the whole engine API" },
  "mock-engine": { label: "Mock: engine calls", title: "Answers come from an in-browser mock of only the engine's own calls, with exactly their fields" },
  engine: { label: "Engine", title: "Answers come from the FieldWatch engine" },
};
const LIVE_PILL = {
  connecting: { label: "Connecting", title: "Opening live updates", on: false },
  live: { label: "Live", title: "Live updates are on", on: true },
  retrying: { label: "Reconnecting", title: "Live updates dropped; refreshing every 15 seconds while they reconnect", on: false },
  polling: { label: "Refreshing every 15 s", title: "No live updates from the engine yet, so the screens refresh every 15 seconds", on: false },
};

/** The FieldWatch mark: a tick in a circle. */
export function Logo({ size = 26 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 26 26" aria-hidden="true">
      <circle cx="13" cy="13" r="12" fill="none" stroke="#fff" strokeWidth="2" />
      <path d="M7 14l4 4 8-9" fill="none" stroke="#f47738" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function Header({ me, live }) {
  const mode = MODE_PILL[API_MODE];
  const status = LIVE_PILL[live] || LIVE_PILL.connecting;
  const areas = me.areas.map((a) => a.name).join(", ") || "No areas";
  // FIELDWATCH_ROLES can rename the engine's role codes, so fall back to the level's name.
  const userLine = [ROLES[me.role] || LEVELS[me.level], areas].filter(Boolean).join(" · ");
  const logout = useLogout();
  const navigate = useNavigate();
  return (
    <header className="fw-header">
      <NavLink to="/" className="fw-brand" aria-label="FieldWatch home">
        <Logo />
        <span className="fw-brand-text">
          <b>FieldWatch</b>
          <small>Field activity and anomaly flags</small>
        </span>
      </NavLink>
      <nav className="fw-nav" aria-label="Main">
        <NavLink to="/" end>Flags</NavLink>
        <NavLink to="/rules">Rules</NavLink>
        {canReviewCampaign(me) && (
          <NavLink to="/learned-rules" aria-label="Learned rules">
            <span className="fw-nav-long">Learned rules</span>
            <span className="fw-nav-short" aria-hidden="true">Learned</span>
          </NavLink>
        )}
        <NavLink to="/scoreboard">Scoreboard</NavLink>
        {canReviewCampaign(me) && (
          // "Review" where the header is tight; the link's name stays "Campaign review".
          <NavLink to="/campaign-review" aria-label="Campaign review">
            <span className="fw-nav-long">Campaign review</span>
            <span className="fw-nav-short" aria-hidden="true">Review</span>
          </NavLink>
        )}
      </nav>
      <div className="fw-header-status">
        <span className={`fw-pill ${API_MODE === "engine" ? "engine" : "mock"}`} title={mode.title}>{mode.label}</span>
        <span className="fw-pill" title={status.title}>
          <span className={`dot ${status.on ? "" : "off"}`} aria-hidden="true" />
          {status.label}
        </span>
        {me.campaign?.day && (
          <span className="fw-pill" title={[me.campaign.name, formatDate(me.campaign.day)].filter(Boolean).join(", ")}>
            {formatDate(me.campaign.day).replace(/ \d{4}$/, "")}
            <span className="fw-year">{formatDate(me.campaign.day).match(/ \d{4}$/)?.[0]}</span>
          </span>
        )}
      </div>
      <div className="fw-user">
        <span className="fw-avatar" aria-hidden="true" title={me.displayName}>{initials(me.displayName)}</span>
        <span className="fw-user-text">
          <b>{me.displayName}</b>
          <small title={userLine}>{userLine}</small>
        </span>
        <Button
          variation="link"
          size="small"
          label={API_MODE === "engine" ? "Sign out" : "Switch user"}
          onClick={() => logout.mutate(undefined, { onSettled: () => navigate("/login") })}
        />
      </div>
    </header>
  );
}

/** Keep --fw-top-h equal to the sticky header's height, for sticky columns below it. */
function useTopHeight(active) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const root = document.documentElement;
    const update = () => root.style.setProperty("--fw-top-h", `${Math.round(el.getBoundingClientRect().height)}px`);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => {
      observer.disconnect();
      root.style.removeProperty("--fw-top-h");
    };
  }, [active]);
  return ref;
}

/** Says when the campaign day is not loaded, so an empty list is not read as "nothing to check". */
function EngineNotice({ areas }) {
  const { data, error } = useHealth();
  if (error) return <Notice tone="error">{error.message}</Notice>;
  if (data && data.data !== "ready") {
    return (
      <Notice tone="warn" title="The campaign day is not loaded">
        Flags and hourly counts may be missing or old. The engine says: {String(data.data).replace(/_/g, " ")}.
      </Notice>
    );
  }
  if (API_MODE === "engine" && !areas.length) return <Notice tone="info">No areas are assigned to you, so there are no flags to show.</Notice>;
  return null;
}

/** Everything behind sign-in: header, replay bar, live updates, page. */
export function SignedInShell() {
  const { data: me } = useMe();
  const location = useLocation();
  const live = useLiveUpdates(!!me);
  const topRef = useTopHeight(!!me);
  // A new page opens at its top; choosing a flag (?flag=) keeps the place.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [location.pathname]);
  if (!me) {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?next=${next}`} replace />;
  }
  const tz = me.campaign?.tz || "Asia/Kolkata";
  return (
    <SessionContext.Provider value={{ me, tz }}>
      <div className="fw-app">
        <a href="#main" className="fw-sr fw-skip">Skip to content</a>
        <div className="fw-top" ref={topRef}>
          <Header me={me} live={live} />
          {me.permissions?.replay && <ReplayBar tz={tz} />}
        </div>
        <main id="main" className="fw-main">
          <EngineNotice areas={me.areas} />
          <Outlet />
        </main>
      </div>
    </SessionContext.Provider>
  );
}
