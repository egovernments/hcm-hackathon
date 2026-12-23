import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { AppContainer } from "@egovernments/digit-ui-react-components";
import { BreadCrumb, Button, HeaderComponent, Loader, Toast } from "@egovernments/digit-ui-components";
import { acceptConsoleSignIn, api, health as readHealth } from "../api";
import { Frame } from "../screen";
import { canClearAll } from "../logic";
import { CSS } from "../style";
import { SCREENS, screenPath } from "../menu";
import { ActionButton } from "../components/parts";
import ProgrammeDesk, { forgetForm } from "./ProgrammeDesk";
import Supervisor from "./Supervisor";
import Supply from "./Supply";

const SLOTS = ["var(--p1)", "var(--p2)", "var(--p3)"];
const PAGES = { programme: ProgrammeDesk, supervisor: Supervisor, supply: Supply };
const NotYet = () => <p className="idel-muted">This screen is not added yet.</p>;

const App = () => {
  const location = useLocation();
  const current = SCREENS.find((s) => location.pathname.replace(/\/+$/, "").endsWith(`/integrated-delivery/${s.code}`));
  const [service, setService] = useState(null);          // { health, programmes } once the service has answered
  const [error, setError] = useState(null);              // { message, retry, signIn }
  const [toast, setToast] = useState(null);
  const [busy, setBusyCount] = useState(0);
  const [updated, setUpdated] = useState("");
  const [refreshTick, setRefreshTick] = useState(0);
  const heading = useRef(null);
  const starting = useRef(0);

  const showError = useCallback((err, retry) => {
    setError(err ? { message: err.message || String(err), retry: retry || null, signIn: !!err.signIn } : null);
  }, []);
  const refresh = useCallback(() => setRefreshTick((n) => n + 1), []);

  const start = useCallback(async () => {
    const mine = ++starting.current;
    setError(null);
    try {
      const health = await readHealth();
      acceptConsoleSignIn(health.access_key_needed && health.console_signin);
      const programmes = await api("/programmes");
      if (mine === starting.current) setService({ health, programmes });
    } catch (err) {
      if (mine === starting.current) showError(err, start);
    }
  }, [showError]);
  const dropStart = useCallback(() => { starting.current++; }, []);        // an answer that arrives after leaving is ignored
  useEffect(() => { start(); return dropStart; }, [start, dropStart]);

  useEffect(() => {
    const offline = () => showError(new Error("You are offline. What you see may be out of date."));
    window.addEventListener("offline", offline);
    return () => window.removeEventListener("offline", offline);
  }, [showError]);

  // On arriving at a screen: its name in the browser tab, the top of the page, and focus on the heading.
  const code = current?.code, title = current?.title;
  useEffect(() => {
    if (!code) return undefined;
    const before = document.title;
    document.title = `${title} · Integrated delivery`;
    window.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
    setUpdated("");
    return () => { document.title = before; };
  }, [code, title]);

  const frame = useMemo(() => {
    const programmes = service?.programmes || [];
    const colour = {}, name = {}, byIntervention = {};
    programmes.forEach((p, i) => { colour[p.id] = SLOTS[i] || "var(--muted)"; name[p.id] = p.name; byIntervention[p.intervention] = p.name; });
    return {
      programmes, colour, name, byIntervention, refreshTick, showError,
      toast: (message) => setToast({ message, at: Date.now() }),
      setBusy: (on) => setBusyCount((n) => Math.max(0, n + (on ? 1 : -1))),
      markUpdated: () => setUpdated("Updated " + new Date().toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" })),
    };
  }, [service, refreshTick, showError]);

  if (!current) return <Navigate to={screenPath("programme")} replace />;
  const health = service?.health;
  const loginPath = `/${window.contextPath || "console"}/employee/user/login`;

  return (
    <Frame.Provider value={frame}>
      <div className="idel">
        <style>{CSS}</style>
        <div className={`idel-bar${busy ? " idel-on" : ""}`} aria-hidden="true" />
        <nav className="wbh-header-container idel-crumbs" aria-label="Breadcrumb">
          <BreadCrumb crumbs={[
            { internalLink: `/${window.contextPath || "console"}/employee`, content: "Home", show: true },
            { internalLink: screenPath("programme"), content: "Integrated delivery", show: true },
            { internalLink: "", content: current.name, show: true },
          ]} />
        </nav>
        <AppContainer className="idel-app">
          <div className="idel-head">
            <HeaderComponent className="idel-title">
              <h1 tabIndex={-1} ref={heading}>{current.title}</h1>
            </HeaderComponent>
            <div className="idel-head-right">
              <span className="idel-updated" aria-live="off">{updated}</span>
              <Button type="button" variation="secondary" size="medium" label="Refresh" onClick={() => (service ? refresh() : start())} />
              {canClearAll(health) ? (
                <ActionButton variation="teritiary" label="Clear all requests" confirm="Press again to clear" working="Clearing…"
                  onAct={async () => {
                    await api("/reset", { method: "POST" });
                    forgetForm();
                    frame.toast("All requests, tasks and visits were cleared.");
                    refresh();
                  }} />
              ) : null}
            </div>
          </div>
          <nav className="idel-tabs" aria-label="Screens">
            {SCREENS.map((s) => (
              <Link key={s.code} to={screenPath(s.code)} aria-current={s.code === current.code ? "page" : undefined}>{s.name}</Link>
            ))}
          </nav>
          {health ? (
            <p className="idel-source">
              {health.note ? health.note.replace(/\.?\s*$/, ". ") : ""}
              {health.hcm_write ? "Results are saved to HCM." : "Results are not saved to HCM (dry run)."}
            </p>
          ) : null}
          {error ? (
            <div className="idel-error" role="alert">
              <span>{error.message}</span>
              {error.signIn
                ? <Link to={loginPath}>Sign in again</Link>
                : error.retry ? <Button type="button" variation="secondary" size="small" label="Try again" onClick={error.retry} /> : null}
            </div>
          ) : null}
          {service ? (
            <Routes>
              {SCREENS.map((s) => {
                const Page = PAGES[s.code] || NotYet;
                return <Route key={s.code} path={`integrated-delivery/${s.code}`} element={<Page />} />;
              })}
            </Routes>
          ) : error ? null : <div className="idel-loading" role="status"><Loader />Loading…</div>}
        </AppContainer>
        {toast ? <Toast key={toast.at} type="success" label={toast.message} transitionTime={6000} onClose={() => setToast(null)} /> : null}
      </div>
    </Frame.Provider>
  );
};

export default App;
