import { createContext, useContext, useEffect, useRef, useState } from "react";
import { Link, Navigate, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useAsk } from "./AskPanel.jsx";
import { Button, Modal, Notice, useToast } from "./ui.jsx";
import { useCampaignId, useCampaigns, useHealth, useLiveUpdates, useLogout, useMe, useReplay, useReplayControl } from "../hooks/fieldwatch/index.js";
import { API_MODE } from "../services/http.js";
import { LEVELS, ROLES, SPEEDS } from "../utils/constants.js";
import { formatDate, formatTime, initials } from "../utils/format.js";
import { canReviewCampaign } from "../utils/campaignReview.js";
import { isReader } from "../utils/rights.js";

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

/** Says that the data is made up. With real data there is nothing to say. */
const MODE_PILL = {
  mock: { label: "Mock API", title: "Answers come from the in-browser mock of the whole engine API" },
  "mock-engine": { label: "Mock: engine calls", title: "Answers come from an in-browser mock of only the engine's own calls, with exactly their fields" },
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
      <circle cx="13" cy="13" r="12" fill="none" stroke="currentColor" strokeWidth="2" />
      <path d="M7 14l4 4 8-9" fill="none" stroke="#f47738" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** The campaign on the screen, for a campaign manager, with the way to another one when the engine lists more. */
function CampaignSwitch({ campaign }) {
  const id = useCampaignId(campaign);
  const { data: list, isError } = useCampaigns();
  const name = (campaign?.id && campaign.name) || id || "This campaign";
  return (
    <div className="fw-campaign-switch">
      <b title={name}>{name}</b>
      {(list?.length > 1 || isError) && <Link to="/campaigns">Change campaign</Link>}
    </div>
  );
}

function Header({ me, live, ask }) {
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
      {canReviewCampaign(me) && <CampaignSwitch campaign={me.campaign} />}
      <div className="fw-header-status">
        {mode && <span className="fw-pill mock" title={mode.title}>{mode.label}</span>}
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
      {ask}
      <div className="fw-user">
        <span className="fw-avatar" aria-hidden="true" title={me.displayName}>{initials(me.displayName)}</span>
        <span className="fw-user-text">
          <b>{me.displayName}</b>
          <small title={userLine}>{userLine}</small>
        </span>
        <Button
          variation="link"
          size="small"
          label={API_MODE === "engine" ? "Logout" : "Switch user"}
          onClick={() => logout.mutate(undefined, { onSettled: () => navigate("/login") })}
        />
      </div>
    </header>
  );
}

const ICONS = {
  expand: "M6.4 6 5 7.4 9.6 12 5 16.6 6.4 18l6-6zm7 0L12 7.4l4.6 4.6-4.6 4.6 1.4 1.4 6-6z",
  collapse: "M17.6 6 19 7.4 14.4 12l4.6 4.6-1.4 1.4-6-6zm-7 0L12 7.4 7.4 12l4.6 4.6-1.4 1.4-6-6z",
  flag: "M14.4 6 14 4H5v17h2v-7h5.6l.4 2h7V6z",
  rules: "M3 17v2h6v-2H3zM3 5v2h10V5H3zm10 16v-2h8v-2h-8v-2h-2v6h2zM7 9v2H3v2h4v2h2V9H7zm14 4v-2H11v2h10zm-6-4h2V7h4V5h-4V3h-2v6z",
  learned: "M9 21h6v-1.5H9V21zm3-19a7 7 0 0 0-4 12.7V17a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1v-2.3A7 7 0 0 0 12 2zm2.4 11.2-.4.3V16h-4v-2.5l-.4-.3a5 5 0 1 1 4.8 0z",
  score: "M5 9.2h3V19H5V9.2zM10.6 5h2.8v14h-2.8V5zm5.6 8H19v6h-2.8v-6z",
  review: "M19 3h-4.2a3 3 0 0 0-5.6 0H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2zm-7 0a1 1 0 1 1 0 2 1 1 0 0 1 0-2zm-2 14-4-4 1.4-1.4L10 14.2l6.6-6.6L18 9l-8 8z",
};

const RAIL_KEY = "fieldwatch.rail";

/**
 * The side rail: icons whose label shows on hover and focus. It expands to show
 * the labels, and the choice is remembered. On a phone it is a labelled row.
 */
function SideNav({ me }) {
  const { pathname } = useLocation();
  const [wide, setWide] = useState(() => localStorage.getItem(RAIL_KEY) === "wide");
  const toggle = () => {
    localStorage.setItem(RAIL_KEY, wide ? "narrow" : "wide");
    setWide(!wide);
  };
  const items = [
    { to: "/", icon: "flag", label: "Flags", on: /^\/($|flags\/|groups\/)/.test(pathname) },
    { to: "/rules", icon: "rules", label: "Rules" },
    ...(canReviewCampaign(me) ? [{ to: "/learned-rules", icon: "learned", label: "Learned rules" }] : []),
    { to: "/scoreboard", icon: "score", label: "Scoreboard" },
    ...(canReviewCampaign(me) ? [{ to: "/campaign-review", icon: "review", label: "Campaign review" }] : []),
  ];
  return (
    <nav className={`fw-rail ${wide ? "wide" : ""}`} aria-label="Main">
      <div>
        {items.map((i) => (
          <Link key={i.to} to={i.to} aria-current={i.on ?? pathname === i.to ? "page" : undefined}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d={ICONS[i.icon]} /></svg>
            <span>{i.label}</span>
          </Link>
        ))}
        <button type="button" aria-expanded={wide} aria-label="Menu labels" onClick={toggle}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d={wide ? ICONS.collapse : ICONS.expand} /></svg>
          <span aria-hidden="true">{wide ? "Collapse" : "Expand"}</span>
        </button>
      </div>
    </nav>
  );
}

const PAGES = { "/rules": "Rules", "/learned-rules": "Learned rules", "/scoreboard": "Scoreboard", "/campaign-review": "Campaign review" };

/** Where the page sits. A flag's and a group's page also get a Back button to the page above them. */
function Breadcrumbs() {
  const { pathname, state } = useLocation();
  const flagId = pathname.match(/^\/flags\/([^/]+)/)?.[1];
  const groupId = pathname.match(/^\/groups\/([^/]+)/)?.[1];
  const here = flagId ? `#${flagId}` : groupId ? `Group ${groupId}` : PAGES[pathname];
  if (!here) return null; // the flag queue is the top of the site
  const from = flagId && state?.group; // the flag was opened from this group's page
  return (
    <nav className="fw-crumbs" aria-label="Breadcrumb">
      {(flagId || groupId) && (
        <Link className="fw-btn small" to={from ? `/groups/${from}` : "/"} aria-label={from ? `Back to group ${from}` : "Back to flags"}>
          <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M20 12H4M11 5l-7 7 7 7" /></svg>
          Back
        </Link>
      )}
      <Link to="/">Flags</Link>
      <span aria-hidden="true">/</span>
      {from && <><Link to={`/groups/${from}`}>Group {from}</Link><span aria-hidden="true">/</span></>}
      <span aria-current="page">{here}</span>
    </nav>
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

/** Says when the campaign is not analysed or its day is not loaded, so an empty list is not read as "nothing to check". */
function EngineNotice({ me }) {
  const { data, error } = useHealth();
  const { pathname } = useLocation();
  if (error) return <Notice tone="error">{error.message}</Notice>;
  if (data?.data === "not_analysed") { // the engine waits for a campaign manager to press Analyse
    if (pathname === "/campaign-review") return null; // the card with the button says it there
    return (
      <Notice tone="info" title="This campaign is not analysed yet">
        {canReviewCampaign(me)
          ? <>New flags appear after an analysis. Start one on the <Link to="/campaign-review">Campaign review</Link> page.</>
          : "New flags appear after a campaign manager starts an analysis."}
      </Notice>
    );
  }
  if (data && data.data !== "ready") {
    return (
      <Notice tone="warn" title="The campaign day is not loaded">
        Flags and hourly counts may be missing or old. The engine says: {String(data.data).replace(/_/g, " ")}.
      </Notice>
    );
  }
  if (API_MODE === "engine" && !me.areas.length) return <Notice tone="info">No areas are assigned to you, so there are no flags to show.</Notice>;
  return null;
}

/** Everything behind sign-in: header, replay bar, live updates, page. */
export function SignedInShell() {
  const { data: me } = useMe();
  const location = useLocation();
  const live = useLiveUpdates(!!me);
  const topRef = useTopHeight(!!me);
  const ask = useAsk(!!me && !isReader(me)); // its answers cover every flag, and readers see only reported ones
  // A new page opens at its top.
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
          <Header me={me} live={live} ask={ask.button} />
          {me.permissions?.replay && <ReplayBar tz={tz} />}
        </div>
        <div className="fw-body">
          <SideNav me={me} />
          <main id="main" className={`fw-main ${ask.open ? "with-ask" : ""}`}>
            <Breadcrumbs />
            <EngineNotice me={me} />
            <Outlet />
          </main>
        </div>
        {ask.panel}
      </div>
    </SessionContext.Provider>
  );
}
