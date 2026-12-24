import { PoweredByDigit } from "./components/PoweredByDigit";
import { useCallback, useEffect, useState } from "react";
import { api } from "./api/client";
import type { MasterData, Microplan } from "./api/types";
import { PlanMasterData } from "./components/Currency";
import { ErrorNote, Spinner } from "./components/ui";
import { Columns } from "./screens/Columns";
import { Files } from "./screens/Files";
import { Home } from "./screens/Home";
import { FinalCheck } from "./screens/check/FinalCheck";
import { Decisions } from "./screens/decisions/Decisions";
import { Suggestions } from "./screens/suggestions/Suggestions";
import { FinalPlan } from "./screens/final/FinalPlan";
import { Places } from "./screens/Places";
import { OverviewPage } from "./screens/overview/OverviewPage";
import { FirstPlan } from "./screens/plan/FirstPlan";
import { Setup } from "./screens/Setup";
import { MasterDataPage } from "./screens/masterData/MasterDataPage";
import { TryPage } from "./screens/try/TryPage";
import { go, readHash, STEPS, type Route, type Step } from "./route";

/** Where a plan opens: the first step that still needs the user. */
function firstStep(plan: Microplan): Step {
  if (plan.status === "draft") return "files";
  if (plan.status === "mapping_review") return "columns";
  if (plan.status === "final") return "final";
  return "plan";
}

/** Steps the backend lets the user use in this status. The plan needs a build, which needs confirmed files. */
function openSteps(plan: Microplan): Set<Step> {
  if (plan.status === "draft") return new Set(["files"]);
  if (plan.status === "mapping_review") return new Set(["files", "columns", "places"]);
  const built: Step[] = ["files", "columns", "places", "plan", "suggestions", "decisions", "check"];
  return new Set(plan.status === "final" ? [...built, "final"] : built);
}

export function App() {
  const [route, setRoute] = useState<Route>(readHash);
  const [plan, setPlan] = useState<Microplan | null>(null);
  const [masterData, setMasterData] = useState<MasterData | null>(null);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    const onHash = () => setRoute(readHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const planId = route.page === "plan" || route.page === "try" ? route.id : null;
  const refreshPlan = useCallback(async () => {
    if (!planId) return;
    try {
      setPlan(await api.microplan(planId));
      setError(null);
    } catch (e) {
      setError(e);
    }
  }, [planId]);

  useEffect(() => {
    setPlan(null);
    void refreshPlan();
  }, [refreshPlan]);

  // The plan's standard figures: their currency for every amount, their note. Old plans have none.
  const masterDataId = plan?.master_data_id ?? null;
  useEffect(() => {
    setMasterData(null);
    if (!masterDataId) return;
    let current = true;
    api.masterData(masterDataId).then(
      (data) => current && setMasterData(data),
      () => undefined, // amounts are then shown without a currency; nothing else depends on it
    );
    return () => {
      current = false;
    };
  }, [masterDataId]);

  const step = route.page === "plan" && plan ? (route.step ?? firstStep(plan)) : null;
  const open = plan ? openSteps(plan) : new Set<Step>();

  return (
    <div>
      <header className="top">
        <div className="bar">
          <Logo />
          <button className="brand" onClick={() => go({ page: "home" })}>
            Smart Microplanner
          </button>
          {plan && planId && <span className="plan">{plan.name}</span>}
          <div className="grow" />
          {route.page !== "home" && (
            <button className="q" onClick={() => go({ page: "home" })}>
              Save &amp; exit
            </button>
          )}
        </div>
        {(route.page === "new" || step || (route.page === "try" && plan)) && (
          <nav className="steps" aria-label="Progress">
            {STEPS.map((s, index) => {
              const current = route.page === "new" ? "setup" : step;
              const currentIndex = STEPS.findIndex((x) => x.step === current);
              const usable = s.step !== "setup" && open.has(s.step) && planId;
              return (
                <button
                  key={s.step}
                  className={`p ${s.step === current ? "now" : index < currentIndex ? "done" : ""}`}
                  disabled={!usable}
                  aria-current={s.step === current ? "step" : undefined}
                  onClick={() => planId && s.step !== "setup" && go({ page: "plan", id: planId, step: s.step })}
                >
                  <div className="line" />
                  {s.name}
                </button>
              );
            })}
          </nav>
        )}
      </header>
      <PlanMasterData.Provider value={masterData}>
        <main>
          {route.page === "home" && <Home />}
          {route.page === "masterData" && <MasterDataPage />}
          {route.page === "new" && <Setup />}
          {route.page === "overview" && <OverviewPage id={route.id} />}
          {route.page === "plan" && (
            <>
              <ErrorNote error={error} />
              {!plan && !error && <Spinner label="Opening the plan…" />}
              {plan && step === "files" && <Files plan={plan} onChange={refreshPlan} />}
              {plan && step === "columns" && <Columns plan={plan} onChange={refreshPlan} />}
              {plan && step === "places" && <Places plan={plan} onChange={refreshPlan} />}
              {plan && step === "plan" && <FirstPlan plan={plan} area={route.area} onChange={refreshPlan} />}
              {plan && step === "decisions" && <Decisions plan={plan} onChange={refreshPlan} />}
              {plan && step === "suggestions" && <Suggestions plan={plan} onChange={refreshPlan} />}
              {plan && step === "check" && <FinalCheck plan={plan} onChange={refreshPlan} />}
              {plan && step === "final" && <FinalPlan plan={plan} onChange={refreshPlan} />}
            </>
          )}
          {route.page === "try" && (
            <>
              <ErrorNote error={error} />
              {!plan && !error && <Spinner label="Opening the plan…" />}
              {plan && <TryPage plan={plan} from={route.from} onChange={refreshPlan} />}
            </>
          )}
        </main>
      </PlanMasterData.Provider>
      <PoweredByDigit />
    </div>
  );
}

function Logo() {
  return (
    <svg width="30" height="30" viewBox="0 0 30 30" aria-hidden="true">
      <path d="M15 2 26.3 8.5v13L15 28 3.7 21.5v-13z" fill="var(--primary)" />
      <path
        d="M15 8.5l5.6 3.3v6.4L15 21.5l-5.6-3.3v-6.4zM15 2v6.5M26.3 21.5l-5.7-3.3M3.7 21.5l5.7-3.3"
        fill="none"
        stroke="#FFFFFF"
        strokeWidth="1.8"
      />
    </svg>
  );
}
