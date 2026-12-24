// The campaign manager's day: what has waited longest, what only the manager can compare, and where problems gather.
import { useMemo } from "react";
import { api } from "../api/client";
import type { FlagRow, Severity, Worker } from "../api/types";
import { Empty, ErrorNote, Meter, SeverityMark, Skeleton, useLoad } from "../components/ui";
import { duplicateDeliveries, type DuplicateDelivery } from "../lib/evidence";
import { RULES, ruleName, shortTitle, teamName } from "../lib/explain";
import { dayNow, sortFlags, waitedMinutes, waiting } from "../lib/filters";
import { duration, num, pct, plural } from "../lib/format";
import { ACTIVE } from "../labels";
import { useLive } from "../live";
import { hrefFor } from "../route";

interface Pair {
  flag: FlagRow;
  child: string;
  records: (DuplicateDelivery & { team: string })[];
}

/** The same child recorded by two teams: each supervisor sees only their own record, so only the manager can compare them. */
const MAX_CHECKED = 10; // one request each
function CrossTeam({ flags, workers }: { flags: FlagRow[]; workers: Worker[] }) {
  const all = flags.filter((f) => f.rule_id === "DUPLICATE_BENEFICIARY");
  const doubles = all.slice(0, MAX_CHECKED);
  const ids = doubles.map((f) => f.id).join(",");
  const q = useLoad(async () => {
    const found: Pair[] = [];
    for (const d of await Promise.all(doubles.map((f) => api.flag(f.id)))) {
      const records = duplicateDeliveries(d.flag.evidence).map((r) => ({
        ...r,
        team: workers.find((w) => w.id === r.worker)?.team_id ?? "",
      }));
      if (new Set(records.map((r) => r.team)).size > 1)
        found.push({ flag: d.flag, child: String(d.flag.evidence["beneficiary"] ?? ""), records });
    }
    return found;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `ids` stands for the flags; a worker's team does not change
  }, [ids]);
  return (
    <section className="c pad" aria-label="Recorded by two teams">
      <h2>Needs you: one child, two teams</h2>
      {q.error ? <ErrorNote error={q.error} onRetry={() => void q.reload()} /> : null}
      {!q.data && !q.error && <Skeleton lines={3} />}
      {q.data?.length === 0 && (
        <p className="muted">
          No flag checked here shows a child recorded by two teams. Finished flags are not included.
        </p>
      )}
      {all.length > MAX_CHECKED && (
        <p className="muted small">
          Only the first {MAX_CHECKED} of {all.length} flags about a child recorded twice were checked.
        </p>
      )}
      {q.data?.map((p) => (
        <div key={p.flag.id} className="pair">
          <p>
            Child {p.child} was recorded as treated by more than one team. Each supervisor sees only their own record.
          </p>
          <div className="records">
            {p.records.map((r, i) => (
              <div key={i}>
                <b>
                  {r.worker}, {r.team ? teamName(r.team) : "unknown team"}
                </b>
                <span>
                  {r.time}, household {r.household ?? "unknown"}
                </span>
              </div>
            ))}
          </div>
          <a className="s" href={hrefFor({ page: "flags", flag: p.flag.id })}>
            Open and comment
          </a>
        </div>
      ))}
    </section>
  );
}

function TeamTable({ team, workers, flags, now }: { team: string; workers: Worker[]; flags: FlagRow[]; now: number }) {
  const mine = flags.filter((f) => f.team_id === team);
  const oldest = waiting(mine)[0];
  const visited = workers.reduce((n, w) => n + w.households_visited, 0);
  const assigned = workers.reduce((n, w) => n + w.households_assigned, 0);
  const rules = [
    ...RULES,
    ...new Set(mine.map((f) => f.rule_id).filter((r) => !(RULES as readonly string[]).includes(r))),
  ];
  return (
    <section className="c pad" aria-label={teamName(team)}>
      <div className="teamhead">
        <h2>{teamName(team)}</h2>
        <span className="grow" />
        <span>
          {num(visited)} of {num(assigned)} households{assigned > 0 ? ` (${pct((100 * visited) / assigned)})` : ""}
        </span>
        <b>{plural(mine.length, "flag")}</b>
        {oldest && <span>longest wait {duration(waitedMinutes(oldest, now))}</span>}
      </div>
      <div className="scroll">
        <table className="t matrix">
          <thead>
            <tr>
              <th scope="col">Worker</th>
              <th scope="col">Households visited</th>
              {rules.map((r) => (
                <th scope="col" key={r}>
                  {ruleName(r)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {workers.map((w) => {
              const his = sortFlags(mine.filter((f) => f.worker_id === w.id));
              return (
                <tr key={w.id}>
                  <th scope="row">{w.id}</th>
                  <td>
                    <span className="row tight nowrap">
                      <Meter
                        value={w.coverage_pct}
                        tone={his.some((f) => f.rule_id === "COVERAGE_GAP") ? "red" : "green"}
                      />
                      {pct(w.coverage_pct)}
                    </span>
                  </td>
                  {rules.map((r) => {
                    const here = his.filter((f) => f.rule_id === r);
                    const top = here[0];
                    return (
                      <td key={r}>
                        {top && (
                          <a
                            href={hrefFor({ page: "flags", flag: top.id })}
                            aria-label={`${w.id}, ${ruleName(r)}: ${plural(here.length, "flag")}, ${top.severity.toLowerCase()}`}
                          >
                            <SeverityMark severity={top.severity as Severity} count={here.length} />
                          </a>
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function ManagerHome() {
  const { state } = useLive();
  const flags = useMemo(() => state?.flags.filter((f) => ACTIVE.includes(f.status)) ?? [], [state]);
  if (!state) return null;
  const now = dayNow(state);
  const queue = waiting(flags);
  const started = flags.length - queue.length;
  const visited = state.workers.reduce((n, w) => n + w.households_visited, 0);
  const assigned = state.workers.reduce((n, w) => n + w.households_assigned, 0);
  const teams = [...new Set(state.workers.map((w) => w.team_id))].sort(
    (a, b) => flags.filter((f) => f.team_id === b).length - flags.filter((f) => f.team_id === a).length,
  );
  const headline =
    flags.length === 0
      ? "No flags need attention"
      : queue.length === 0
        ? `All ${plural(flags.length, "flag")} are being handled`
        : `${plural(queue.length, "flag")} ${queue.length === 1 ? "is" : "are"} waiting, ${started ? `${num(started)} being handled` : "none being handled"}`;
  return (
    <>
      <div className="headline">
        <div>
          <h1>{headline}</h1>
          <p className="muted">
            {assigned > 0 &&
              `${num(visited)} of ${num(assigned)} households visited (${pct((100 * visited) / assigned)}). `}
            Each flag is reviewed by the person responsible, normally the team&apos;s supervisor. You can comment on any
            flag.
          </p>
        </div>
      </div>
      <div className="stack">
        <div className="pairgrid">
          <section className="c pad" aria-label="Waiting longest">
            <h2>Waiting longest</h2>
            {queue.length === 0 ? (
              <Empty title="Nothing is waiting">Every flag has been picked up.</Empty>
            ) : (
              <ul className="waitlist">
                {queue.slice(0, 4).map((f) => (
                  <li key={f.id}>
                    <a href={hrefFor({ page: "flags", flag: f.id })}>
                      <b>
                        {f.worker_id}, {ruleName(f.rule_id).toLowerCase()}
                      </b>
                      <span className="muted small">
                        {teamName(f.team_id)}. {shortTitle(f)}
                      </span>
                    </a>
                    <b className="nowrap">{duration(waitedMinutes(f, now))}</b>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <CrossTeam flags={flags} workers={state.workers} />
        </div>
        {teams.map((t) => (
          <TeamTable key={t} team={t} workers={state.workers.filter((w) => w.team_id === t)} flags={flags} now={now} />
        ))}
      </div>
    </>
  );
}
