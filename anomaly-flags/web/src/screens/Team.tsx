import { useMemo, useState } from "react";
import { FlagMap } from "../components/FlagMap";
import { Empty, Meter } from "../components/ui";
import { teamName } from "../lib/explain";
import { sortWorkers, type WorkerSort } from "../lib/filters";
import { clock, num, pct } from "../lib/format";
import { ACTIVE } from "../labels";
import { useLive } from "../live";
import { go } from "../route";

const COLUMNS: { key: WorkerSort; label: string; right?: boolean }[] = [
  { key: "id", label: "Worker" },
  { key: "coverage_pct", label: "Households visited" },
  { key: "deliveries", label: "Deliveries", right: true },
  { key: "per_hour", label: "Per hour", right: true },
  { key: "route_km", label: "Route (km)", right: true },
  { key: "open_flags", label: "Flags to handle", right: true },
];
const openFlag = (id: number) => go({ page: "flags", flag: id });

export function Team() {
  const { state } = useLive();
  const [by, setBy] = useState<WorkerSort>("id");
  const [desc, setDesc] = useState(false);
  const rows = useMemo(() => (state ? sortWorkers(state.workers, by, desc) : []), [state, by, desc]);
  const flags = useMemo(() => state?.flags.filter((f) => ACTIVE.includes(f.status)) ?? [], [state]);
  if (!state) return null;
  const manager = state.user.role === "manager";
  const behind = new Set(flags.filter((f) => f.rule_id === "COVERAGE_GAP").map((f) => f.worker_id));
  const sortBy = (key: WorkerSort) => {
    if (key === by) setDesc(!desc);
    else {
      setBy(key);
      setDesc(key !== "id");
    }
  };
  return (
    <>
      <div className="headline">
        <h1>{manager ? "Teams" : "My team"}</h1>
      </div>
      <div className="stack">
        <section className="c nopad" aria-label="Areas and flags">
          <FlagMap
            workers={state.workers}
            flags={flags}
            onSelect={openFlag}
            height={380}
            label="Map of worker areas and flags to handle"
          />
          <p className="legend small muted">
            Circles are assigned areas. Dots are flags to handle: <i className="dot high" /> high{" "}
            <i className="dot medium" /> medium <i className="dot low" /> low. Choose a dot to open the flag.
          </p>
        </section>
        <section className="c pad" aria-label="Team activity">
          {rows.length === 0 ? (
            <Empty title="No workers in your scope">Workers appear once your team has been assigned.</Empty>
          ) : (
            <div className="scroll">
              <table className="t">
                <thead>
                  <tr>
                    {COLUMNS.map((c) => (
                      <th
                        key={c.key}
                        className={c.right ? "r" : ""}
                        aria-sort={by === c.key ? (desc ? "descending" : "ascending") : "none"}
                      >
                        <button className="sortbtn" onClick={() => sortBy(c.key)}>
                          {c.label} {by === c.key ? (desc ? "▼" : "▲") : ""}
                        </button>
                      </th>
                    ))}
                    <th className="r">Last sync</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((w) => (
                    <tr key={w.id}>
                      <td>
                        <b>{w.id}</b>
                        <div className="muted small">
                          {w.area}
                          {manager ? `, ${teamName(w.team_id)}` : ""}
                        </div>
                      </td>
                      <td>
                        <div className="row tight nowrap">
                          <Meter value={w.coverage_pct} tone={behind.has(w.id) ? "red" : "green"} />
                          <span>
                            {pct(w.coverage_pct)}{" "}
                            <span className="muted small">
                              ({w.households_visited} of {w.households_assigned})
                            </span>
                          </span>
                        </div>
                      </td>
                      <td className="r">{num(w.deliveries)}</td>
                      <td className="r">{num(w.per_hour, 1)}</td>
                      <td className="r">{num(w.route_km, 1)}</td>
                      <td className="r">{num(w.open_flags)}</td>
                      <td className="r">{w.last_sync ? clock(w.last_sync) : "never"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
