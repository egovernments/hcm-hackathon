import { useEffect, useState } from "react";
import { ErrorNote, Skeleton } from "./components/ui";
import { LiveProvider, useLive } from "./live";
import { Shell } from "./Shell";
import { pageFor, readHash, type Route } from "./route";
import { Alerts } from "./screens/Alerts";
import { Campaigns } from "./screens/Campaigns";
import { Feedback } from "./screens/Feedback";
import { Flags } from "./screens/Flags";
import { Login } from "./screens/Login";
import { ManagerHome } from "./screens/ManagerHome";
import { Metrics } from "./screens/Metrics";
import { Rules } from "./screens/Rules";
import { Team } from "./screens/Team";
import { SessionProvider, useSession } from "./session";

function Pages() {
  const [route, setRoute] = useState<Route>(readHash);
  const { state, error, refresh } = useLive();
  const { user } = useSession();
  useEffect(() => {
    const onHash = () => setRoute(readHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  const page = pageFor(user?.role ?? "supervisor", route.page);

  return (
    <Shell page={page} flagOpen={route.flag !== null}>
      {!state && error ? (
        <ErrorNote error={error} onRetry={() => void refresh()} />
      ) : !state ? (
        <div className="c pad" role="status" aria-label="Loading flags">
          <Skeleton lines={5} />
        </div>
      ) : (
        <>
          {page === "campaigns" && <Campaigns campaign={route.campaign} team={route.team} problem={route.problem} />}
          {page === "today" && <ManagerHome />}
          {page === "flags" && <Flags flag={route.flag} />}
          {page === "team" && <Team />}
          {page === "rules" && <Rules />}
          {page === "feedback" && <Feedback />}
          {page === "metrics" && <Metrics />}
          {page === "alerts" && <Alerts />}
        </>
      )}
    </Shell>
  );
}

function Gate() {
  const { user } = useSession();
  if (!user) return <Login />;
  return (
    <LiveProvider key={user.id}>
      <Pages />
    </LiveProvider>
  );
}

export function App() {
  return (
    <SessionProvider>
      <Gate />
    </SessionProvider>
  );
}
