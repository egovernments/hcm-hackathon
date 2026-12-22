import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { boundaryName, createApi } from "./api.js";
import { tasksOf } from "./domain.js";
import { Notice } from "./ui.jsx";
import SignIn from "./screens/SignIn.jsx";
import ChooseBoundary from "./screens/ChooseBoundary.jsx";
import Home from "./screens/Home.jsx";
import Register from "./screens/Register.jsx";
import Household from "./screens/Household.jsx";
import Summary from "./screens/Summary.jsx";

const SESSION = "hcm-integrated-session";
const readSession = () => {
  try { return JSON.parse(sessionStorage.getItem(SESSION)); } catch { return null; }
};
const toInputDate = (time) => {
  const date = new Date(time);
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
};

export default function App() {
  const [session, setSession] = useState(readSession);
  const [projects, setProjects] = useState(null);
  const [project, setProject] = useState(null);
  const [households, setHouseholds] = useState(null);
  const [view, setView] = useState({ name: "home" });
  const [error, setError] = useState(null);
  const [demoDate, setDemoDate] = useState(null);
  const [clock, setClock] = useState(Date.now);
  const main = useRef(null);
  const shownProject = useRef(null);
  shownProject.current = project?.id;

  // Tasks open and close at midnight even when the app stays open
  useEffect(() => {
    const timer = setInterval(() => setClock(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const now = useMemo(() => {
    if (!demoDate) return clock;
    const [year, month, day] = demoDate.split("-").map(Number);
    return new Date(year, month - 1, day, 12).getTime();
  }, [clock, demoDate]);

  const api = useMemo(() => session && createApi(session), [session]);
  const tasks = useMemo(() => tasksOf(project), [project]);

  const signOut = useCallback(() => {
    sessionStorage.removeItem(SESSION);
    setSession(null); setProjects(null); setProject(null); setHouseholds(null); setError(null);
    setView({ name: "home" });
  }, []);
  const failed = useCallback((problem) => (problem.status === 401 ? signOut() : setError(problem.message)), [signOut]);

  const loadProjects = useCallback(async () => {
    setError(null);
    try {
      const mine = await api.myProjects();
      setProjects(mine);
      if (mine.length === 1) setProject(mine[0]);
    } catch (problem) { failed(problem); }
  }, [api, failed]);
  const loadHouseholds = useCallback(async () => {
    setError(null);
    // A slow answer for the boundary shown before must not replace the one chosen since
    const stillShown = () => shownProject.current === project.id;
    try {
      const found = await api.households(project, tasks);
      if (stillShown()) setHouseholds(found);
    } catch (problem) { if (stillShown()) failed(problem); }
  }, [api, project, tasks, failed]);

  useEffect(() => { if (api) loadProjects(); }, [api, loadProjects]);
  useEffect(() => { if (project) loadHouseholds(); }, [project, loadHouseholds]);
  useEffect(() => { window.scrollTo(0, 0); main.current?.focus({ preventScroll: true }); }, [view, project]);

  if (!session) {
    return <SignIn onSignedIn={(next) => { sessionStorage.setItem(SESSION, JSON.stringify(next)); setSession(next); }} />;
  }

  const chooseProject = (id) => {
    if (id === project.id) return;
    setHouseholds(null); setError(null);
    setProject(projects.find((item) => item.id === id));
  };
  const goHome = () => setView({ name: "home" });
  const addRecords = (householdId, saved) => setHouseholds((current) => current.map((household) => household.id !== householdId ? household : {
    ...household,
    members: household.members.map((member) => ({ ...member, records: [...member.records, ...saved.filter((s) => s.memberId === member.id).map((s) => s.record)] })),
  }));
  const shared = { api, project, tasks, now, households: households ?? [], goHome, failed };

  let screen;
  if (error) {
    screen = <Notice tone="error" title="Could not load your work" action={{ label: "Try again", onClick: project ? loadHouseholds : loadProjects }}>{error}</Notice>;
  } else if (!projects || (project && !households)) {
    screen = <p className="loading" role="status">Loading your campaign…</p>;
  } else if (!project) {
    screen = <ChooseBoundary projects={projects} now={now} onChoose={setProject} />;
  } else if (view.name === "register") {
    screen = <Register {...shared} onRegistered={async (id) => { await loadHouseholds(); setView({ name: "household", id }); }} />;
  } else if (view.name === "household") {
    const household = households.find((item) => item.id === view.id);
    screen = household
      ? <Household key={household.id} {...shared} household={household} onSaved={addRecords} open={(id) => setView({ name: "household", id })} register={() => setView({ name: "register" })} />
      : <Notice tone="error" title="This household is still being saved" action={{ label: "Load again", onClick: loadHouseholds }}>It was registered, but the server does not list it yet.</Notice>;
  } else if (view.name === "summary") {
    screen = <Summary {...shared} open={(id) => setView({ name: "household", id })} signOut={signOut} />;
  } else {
    screen = <Home {...shared} open={(id) => setView({ name: "household", id })} register={() => setView({ name: "register" })} finish={() => setView({ name: "summary" })} />;
  }

  // Only on the household list: elsewhere a switch would throw away answers that are not saved yet
  const switchable = project && projects?.length > 1 && view.name === "home";
  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <p className="topbar-title">{project ? project.name : "HCM"}{project && !switchable && <span>{boundaryName(project)}</span>}</p>
          <div className="topbar-actions">
            {switchable && (
              <label className="boundary-select">Boundary
                <select value={project.id} onChange={(event) => chooseProject(event.target.value)}>
                  {[...projects].sort((a, b) => boundaryName(a).localeCompare(boundaryName(b))).map((item) => <option key={item.id} value={item.id}>{boundaryName(item)}</option>)}
                </select>
              </label>
            )}
            <button type="button" className="bar-button" onClick={signOut}>Sign out</button>
          </div>
        </div>
      </header>
      {__DEMO__ && (
        <div className="demo-bar">
          <label htmlFor="demo-date">Demo data. Show the app as on</label>
          <input id="demo-date" type="date" value={toInputDate(now)} onChange={(event) => setDemoDate(event.target.value || null)} />
          {demoDate && <button type="button" className="link" onClick={() => setDemoDate(null)}>Back to today</button>}
        </div>
      )}
      <main ref={main} tabIndex={-1}>{screen}</main>
    </>
  );
}
