// The open flags in groups: one line per group under Do now, Quick check and Can wait.
// A line opens the group's own page, as a flag's row opens the flag's page.
// The engine forms the groups with fixed rules. A group says that flags look alike, not that they are true.

import { Link } from "react-router-dom";
import { ErrorState, Loader, SeverityTag } from "./ui.jsx";
import { useAreaName } from "../hooks/fieldwatch/index.js";
import { EmptyFlags } from "./EmptyFlags.jsx";
import { Pager } from "./Pager.jsx";
import { PAGE_SIZE, rowLabel } from "../utils/constants.js";
import { plural, timerFor } from "../utils/format.js";
import "../styles/groups.css";

/** How each user last looked at the flags ("all", "suggested" or "grouped"), so coming back from a flag or a group shows the same. */
export const lastView = {};

const LANES = {
  DO_NOW: { label: "Do now", hint: "Due soon, escalated, far above the limit, or often confirmed before" },
  QUICK_CHECK: { label: "Quick check", hint: "Flags like these were often dismissed before" },
  CAN_WAIT: { label: "Can wait", hint: "Not urgent, and past decisions on flags like these show no clear pattern" },
};

/** "21 to 44", or null when the flags come from different rules. */
export const range = (g) => (g.measuredMax == null ? null : g.measuredMin === g.measuredMax ? `${g.measuredMax}` : `${g.measuredMin} to ${g.measuredMax}`);

/** "24 workers", "Worker distributor_12", or the code when the engine has no name. */
export function who(g) {
  if (g.kind === "AREA") return plural(g.workers, "worker");
  return g.workerRef ? `Worker ${g.workerName || g.workerRef}` : "Whole area";
}

function GroupLine({ group, now, tz, nameOf }) {
  const timer = timerFor(group, now, tz);
  const single = group.kind === "SINGLE";
  return (
    <li className={single ? undefined : "group"}>
      <Link className="line" to={single ? `/flags/${group.flagId}` : `/groups/${group.id}`}>
        <span className="name">
          <b>{!single && <><span className="fw-tag group">Group</span> </>}{group.title}</b>
          <span className="fw-small fw-muted">
            {who(group)} · Area {nameOf(group.areaPath)}{range(group) && ` · ${range(group)}, limit ${group.threshold}`}
          </span>
        </span>
        <span className="count fw-num">{single ? "1 flag" : plural(group.openFlags, "flag")}</span>
        <SeverityTag severity={group.severity} />
        <span className="due">{timer ? <span className={`fw-timer ${timer.tone}`}>{timer.text}</span> : <span className="fw-small fw-muted">No deadline</span>}</span>
        <span className="fw-btn small">{rowLabel(group.status, group.canAct)}{!single && ` (${group.openFlags})`}</span>
      </Link>
    </li>
  );
}

/** The groups, a page of lines at a time. */
export function FlagGroups({ query, now, tz, empty, offset, onPage }) {
  const { data, error, isLoading, refetch } = query;
  const nameOf = useAreaName();
  if (isLoading) return <Loader label="Loading groups" />;
  if (error) return <ErrorState error={error} onRetry={refetch} />;
  const groups = data.Cases;
  if (!groups.length) return <EmptyFlags kind={empty} />;
  // Groups that were dealt with leave the list, and may take the last page with them.
  const from = Math.min(offset, Math.max(0, Math.ceil(groups.length / PAGE_SIZE) - 1) * PAGE_SIZE);
  const page = groups.slice(from, from + PAGE_SIZE);
  const total = data.Lanes.reduce((n, l) => n + l.flags, 0);

  return (
    <div className="fw-groups">
      <p className="fw-queue-bar" aria-live="polite">
        <b>{plural(total, "open flag")} in {plural(data.TotalCount, "line")}.</b> Open a line to check it and decide once for the group. No flag is hidden.
      </p>
      {data.Lanes.filter((l) => page.some((g) => g.lane === l.lane)).map(({ lane, cases, flags }) => (
        <section key={lane} className={`lane ${lane}`} aria-labelledby={`lane-${lane}`}>
          <header>
            <h3 id={`lane-${lane}`}>{LANES[lane].label}</h3>
            <span className="fw-small fw-muted">{LANES[lane].hint}</span>
            <span className="fw-small fw-num total">{plural(cases, "line")} · {plural(flags, "flag")}</span>
          </header>
          <ul>
            {page.filter((g) => g.lane === lane).map((g) => <GroupLine key={g.id ? `g${g.id}` : `f${g.flagId}`} group={g} now={now} tz={tz} nameOf={nameOf} />)}
          </ul>
        </section>
      ))}
      <Pager label="Pages of groups" offset={from} count={page.length} total={groups.length} onPage={onPage} />
    </div>
  );
}
