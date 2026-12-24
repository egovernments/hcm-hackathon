// The daily work: who to speak to on the left, the chosen flag on the right. On a phone the list and the flag are two pages.
import { useMemo, useState } from "react";
import { Empty, SeverityMark } from "../components/ui";
import { shortTitle, teamName } from "../lib/explain";
import { NO_FILTER, dayNow, filterFlags, groupByWorker, sortFlags, waitedMinutes, waiting } from "../lib/filters";
import { clock, duration, num, pct, plural } from "../lib/format";
import { ACTIVE, FINISHED, STATUS } from "../labels";
import { useLive } from "../live";
import { go, hrefFor } from "../route";
import { FlagView } from "./FlagView";

export function Flags({ flag }: { flag: number | null }) {
  const { state } = useLive();
  const [tab, setTab] = useState<"active" | "finished">("active");
  const [text, setText] = useState("");
  // Without a flag in the address the first one is shown. It is held, so a new flag never swaps the page under the reader.
  const [held, setHeld] = useState<number | null>(null);
  const flags = useMemo(() => state?.flags ?? [], [state]);
  const todo = useMemo(() => sortFlags(flags.filter((f) => ACTIVE.includes(f.status))), [flags]);
  const finished = useMemo(
    () => flags.filter((f) => FINISHED.includes(f.status)).sort((a, b) => (b.closed_sim ?? 0) - (a.closed_sim ?? 0)),
    [flags],
  );
  const inOrder = useMemo(() => groupByWorker(todo).flatMap((g) => g.flags), [todo]);
  const first = inOrder[0]?.id ?? null;
  if (held === null && first !== null) setHeld(first);
  if (held !== null && !flags.some((f) => f.id === held)) setHeld(null);
  const current = flag ?? held;
  if (!state) return null;

  const all = tab === "active" ? todo : finished;
  const groups = groupByWorker(filterFlags(all, { ...NO_FILTER, scope: "all", text }));
  const people = new Set(todo.map((f) => f.worker_id)).size;
  const high = todo.filter((f) => f.severity === "HIGH").length;
  const now = dayNow(state);
  const oldest = waiting(flags)[0];
  const visited = state.workers.reduce((n, w) => n + w.households_visited, 0);
  const assigned = state.workers.reduce((n, w) => n + w.households_assigned, 0);
  const manager = state.user.role === "manager";
  // The same worker's other flags come next: it is one conversation.
  const worker = flags.find((f) => f.id === current)?.worker_id;
  const rest = inOrder.filter((f) => f.id !== current);
  const next = rest.find((f) => f.worker_id === worker) ?? rest[0];

  return (
    <div className={`triage ${flag !== null ? "has-flag" : ""}`}>
      <div className="headline">
        <div>
          <h1>{people === 0 ? "Nothing left to handle" : `${plural(people, "worker")} to speak to`}</h1>
          <p className="muted">
            {todo.length === 0
              ? flags.length === 0
                ? "No flags have been raised yet."
                : "Every flag has been handled."
              : `${plural(todo.length, "flag")} to handle, ${high ? `${num(high)} high priority` : "none high priority"}`}
          </p>
        </div>
        <dl className="glance">
          {oldest && (
            <div>
              <dd>{duration(waitedMinutes(oldest, now))}</dd>
              <dt>longest wait</dt>
            </div>
          )}
          {assigned > 0 && (
            <div>
              <dd>
                {num(visited)} of {num(assigned)}
              </dd>
              <dt>households visited ({pct((100 * visited) / assigned)})</dt>
            </div>
          )}
        </dl>
      </div>

      <div className="split">
        <section className="c queue" aria-label="Flags by worker">
          <div className="tabs" role="group" aria-label="Which flags">
            <button aria-pressed={tab === "active"} onClick={() => setTab("active")}>
              To handle ({num(todo.length)})
            </button>
            <button aria-pressed={tab === "finished"} onClick={() => setTab("finished")}>
              Finished ({num(finished.length)})
            </button>
          </div>
          {(all.length > 8 || text !== "") && (
            <div className="search">
              <input
                className="i"
                type="search"
                placeholder="Search worker, rule or number"
                aria-label="Search flags"
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
            </div>
          )}
          {groups.length === 0 &&
            (text !== "" ? (
              <Empty
                title="No flags match"
                action={
                  <button className="s" onClick={() => setText("")}>
                    Clear the search
                  </button>
                }
              />
            ) : (
              <Empty title={tab === "active" ? "No flags right now" : "Nothing finished yet"}>
                {tab === "active"
                  ? "New flags appear here on their own."
                  : "Flags you close or dismiss will appear here."}
              </Empty>
            ))}
          {groups.map((g) => (
            <div className="person" key={g.worker}>
              <div className="ph">
                <span>
                  <b>{g.worker}</b>{" "}
                  {manager ? teamName(g.team) : (state.workers.find((w) => w.id === g.worker)?.area ?? "")}
                </span>
                <span>{plural(g.flags.length, "flag")}</span>
              </div>
              {g.flags.map((f) => (
                <a
                  key={f.id}
                  className="flagrow"
                  href={hrefFor({ page: "flags", flag: f.id })}
                  aria-current={f.id === current ? "true" : undefined}
                >
                  <span className="fl">
                    <SeverityMark severity={f.severity} />
                    <span>
                      {f.status === "OPEN"
                        ? `waiting ${duration(waitedMinutes(f, now))}`
                        : `${STATUS[f.status].text}${f.closed_sim ? ` ${clock(f.closed_sim)}` : ""}`}
                    </span>
                  </span>
                  <span className="ft">{shortTitle(f)}</span>
                </a>
              ))}
            </div>
          ))}
        </section>
        <div className="chosen">
          {flag !== null && (
            <a className="back" href={hrefFor({ page: "flags", flag: null })}>
              <span aria-hidden="true">‹</span> All flags
            </a>
          )}
          {current !== null && (
            <FlagView
              key={current}
              id={current}
              onNext={
                next
                  ? () => {
                      setTab("active");
                      go({ page: "flags", flag: next.id });
                      window.scrollTo?.({ top: 0 });
                    }
                  : null
              }
            />
          )}
        </div>
      </div>
    </div>
  );
}
