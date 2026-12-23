// The open flags in groups: one line per group under Do now, Quick check and Can wait.
// A line opens in place, one at a time, and one decision goes to every flag left ticked in it.
// The engine forms the groups with fixed rules. A group says that flags look alike, not that they are true.

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Button, ErrorState, Loader, Notice, SeverityTag, StatusTag, useToast } from "./ui.jsx";
import { EmptyFlags } from "./EmptyFlags.jsx";
import { GroupDialog } from "./GroupDialog.jsx";
import { Pager } from "./Pager.jsx";
import { ACTIONS, ACTION_ORDER, PAGE_SIZE, RULE_INFO } from "../utils/constants.js";
import { areaShort, formatDate, plural, timerFor } from "../utils/format.js";
import { useGroup, useGroupDecision } from "../hooks/fieldwatch/index.js";
import "../styles/groups.css";

const LANES = {
  DO_NOW: { label: "Do now", hint: "Due soon, escalated, far above the limit, or often confirmed before" },
  QUICK_CHECK: { label: "Quick check", hint: "Flags like these were often dismissed before" },
  CAN_WAIT: { label: "Can wait", hint: "Nothing urgent yet" },
};
const DONE = { START_REVIEW: "Review started on", CONFIRM: "Confirmed", RECORD_ACTION: "Action recorded on", CLOSE: "Closed", DISMISS: "Dismissed" };
const SKIPPED = {
  CHANGED: "changed while you were looking",
  MOVE_NOT_ALLOWED: "not at this step",
  NOT_ESCALATED: "not escalated to your level",
  NOT_IN_CASE: "no longer in this group",
};

const range = (g) => (g.measuredMin === g.measuredMax ? `${g.measuredMax}` : `${g.measuredMin} to ${g.measuredMax}`);

/** "24 workers · area a1", "3 flags of W-12 · area a2". */
function where(g) {
  const area = `Area ${areaShort(g.areaPath)}`;
  if (g.kind === "AREA") return `${plural(g.workers, "worker")} · ${area}`;
  return `${g.workerRef ? `Worker ${g.workerRef}` : "Whole area"} · ${area}`;
}

function whyTogether(g) {
  if (g.kind === "WORKER") return "Several flags of one worker in the same area.";
  return `The same rule, area and day (${formatDate(g.day)}), for ${plural(g.workers, "worker")}.`;
}

/** One flag of the group. The box only ticks; the rest of the row is the link to the flag's page. A flag the user may only read has no box. */
function FlagTick({ flag, ticked, onTick }) {
  const unit = RULE_INFO[flag.ruleId]?.unit || "";
  return (
    <li>
      {flag.canAct ? (
        <input type="checkbox" checked={ticked} onChange={(e) => onTick(e.target.checked)}
          aria-label={`Keep flag #${flag.id} of ${flag.workerRef || "the whole area"} in the group`} />
      ) : <span aria-hidden="true" />}
      <span>
        <b>{flag.workerRef || "Whole area"}</b> <span className="fw-small fw-muted">{flag.title}</span>
        {!flag.canAct && <> <span className="fw-tag readonly">Read only</span></>}
      </span>
      <span className="fw-small fw-num" title={unit}>{flag.measured} <span className="fw-muted">limit {flag.threshold}</span></span>
      <StatusTag status={flag.status} />
      <Link className="fw-small open-flag" to={`/flags/${flag.id}`} aria-label={`Open flag #${flag.id}`}>#{flag.id}</Link>
    </li>
  );
}

/** The unticked flags of a group. Kept while the user looks at a flag's page; a sign-in or sign-out empties the cache. */
function useUnticked(id) {
  const qc = useQueryClient();
  const key = ["unticked", id];
  const [out, setOut] = useState(() => qc.getQueryData(key) ?? new Set());
  const save = (next) => {
    qc.setQueryDefaults(["unticked"], { gcTime: Infinity });
    qc.setQueryData(key, next);
    setOut(next);
  };
  return [out, save];
}

function OpenGroup({ id, onFinished, onNext, hasNext }) {
  const { data: group, error, isLoading, refetch } = useGroup(id);
  const decision = useGroupDecision();
  const toast = useToast();
  const [out, setOut] = useUnticked(id);
  const [all, setAll] = useState(out.size > 0);
  const [action, setAction] = useState(null); // the step whose dialog is open
  const [skipped, setSkipped] = useState([]);

  if (isLoading) return <Loader label="Loading group" />;
  if (error) return <ErrorState error={error} onRetry={refetch} />;
  if (!group?.flags) return <Notice tone="info">This group has no open flags for you.</Notice>;

  const flags = group.flags.filter((f) => !["CLOSED", "DISMISSED"].includes(f.status));
  const sample = flags.filter((f) => group.sample?.includes(f.id));
  const shown = all ? flags : sample;
  const kept = flags.filter((f) => f.canAct && !out.has(f.id));
  const locked = flags.filter((f) => !f.canAct).length;
  const takeOut = flags.filter((f) => out.has(f.id)).map((f) => f.id);
  const actions = ACTION_ORDER.filter((a) => group.allowedActions.includes(a));

  const tick = (flag, on) => {
    const next = new Set(out);
    if (on) next.delete(flag.id); else next.add(flag.id);
    setOut(next);
  };

  const decide = async (step) => {
    const result = await decision.mutateAsync({ group, flags: kept, takeOut, ...step });
    const parts = [`${DONE[step.workflow.action]} ${plural(result.Decided.length, "flag")}.`];
    if (result.TakenOut.length) parts.push(`${plural(result.TakenOut.length, "flag")} taken out and still open.`);
    toast(parts.join(" "), "success");
    setSkipped(result.Skipped);
    setOut(new Set());
    setAction(null);
    if (!result.Skipped.length && !result.Case?.openFlags) onFinished();
  };
  const start = () => decide({ workflow: { action: "START_REVIEW" } }).catch(() => {}); // decision.error shows below

  return (
    <>
      <p className="why">{whyTogether(group)} Looking alike does not prove they have the same cause.</p>
      {group.innocentReason && <p className="innocent"><b>Possible innocent reason:</b> {group.innocentReason}</p>}
      {skipped.length > 0 && (
        <Notice tone="warn" title={`${plural(skipped.length, "flag")} left as before`}>
          {skipped.map((s) => `#${s.id}: ${SKIPPED[s.reason] || s.reason}`).join(" · ")}
        </Notice>
      )}
      <h4>{all || sample.length === flags.length ? `All ${plural(flags.length, "flag")}` : `Look at these ${sample.length} of ${flags.length} first`}</h4>
      <p className="fw-small fw-muted">
        {!all && sample.length < flags.length && "From the highest to the lowest value. "}
        {locked < flags.length && "Untick a flag that does not belong here. It leaves the group with your decision and stays open. "}
        {locked > 0 && locked < flags.length && `${plural(locked, "flag")} marked Read only ${locked === 1 ? "has" : "have"} not been escalated to your level, so your decision leaves ${locked === 1 ? "it" : "them"} as before.`}
      </p>
      <ul className={`flags ${all ? "all" : ""}`}>{shown.map((f) => <FlagTick key={f.id} flag={f} ticked={f.canAct && !out.has(f.id)} onTick={(on) => tick(f, on)} />)}</ul>
      {sample.length < flags.length && <Button variation="link" size="small" label={all ? "Show only the sample" : `Show all ${flags.length} flags`} onClick={() => setAll(!all)} />}
      {decision.error && !action && <Notice tone="error">{decision.error.message}</Notice>}
      <div className="foot">
        {actions.map((a, i) => (
          <Button key={a} variation={i === 0 ? "primary" : "secondary"} disabled={!kept.length || decision.isPending}
            label={`${ACTIONS[a].label} (${kept.length})`} onClick={a === "START_REVIEW" ? start : () => setAction(a)} />
        ))}
        {!actions.length && <span className="fw-small fw-muted">Read only: these flags have not been escalated to your level.</span>}
        {takeOut.length > 0 && <span className="fw-small fw-muted">{plural(takeOut.length, "flag")} will be taken out</span>}
        {hasNext && <Button variation="link" className="next" label="Next group" onClick={onNext} />}
      </div>
      {action && createPortal(
        <GroupDialog action={action} count={kept.length} sampleSize={sample.length} needsSample={action === "DISMISS" && kept.length >= group.sampleFrom}
          onSave={decide} onClose={() => setAction(null)} />, document.body)}
    </>
  );
}

function GroupLine({ group, open, onToggle, now, tz, lineRef, children }) {
  const timer = timerFor(group, now, tz);
  const single = group.kind === "SINGLE";
  const facts = (
    <>
      <span className="name">
        <b>{group.title}</b>
        <span className="fw-small fw-muted">
          {where(group)}{group.measuredMax != null && ` · ${range(group)}, limit ${group.threshold}`}
        </span>
      </span>
      <span className="count fw-num">{single ? "1 flag" : plural(group.openFlags, "flag")}</span>
      <SeverityTag severity={group.severity} />
      <span className="due">{timer ? <span className={`fw-timer ${timer.tone}`}>{timer.text}</span> : <span className="fw-small fw-muted">No deadline</span>}</span>
    </>
  );
  if (single) {
    return <li><Link className="line" to={`/flags/${group.flagId}`}><span className="chev-space" aria-hidden="true" />{facts}</Link></li>;
  }
  return (
    <li className={open ? "open" : undefined}>
      <button type="button" className="line" aria-expanded={open} aria-controls={`group-${group.id}`} onClick={onToggle} ref={lineRef}>
        <span className="chev" aria-hidden="true" />{facts}
      </button>
      {open && <div className="body" id={`group-${group.id}`}>{children}</div>}
    </li>
  );
}

/** The groups, a page of lines at a time. The open group is in the address, so Back from a flag's page returns to it. */
export function FlagGroups({ query, now, tz, empty, onPage }) {
  const { data, error, isLoading, refetch } = query;
  const [params, setParams] = useSearchParams();
  const lines = useRef({});
  const focusNext = useRef(null);
  const openId = Number(params.get("group")) || null;
  const show = (id) => setParams((p) => { if (id) p.set("group", id); else p.delete("group"); return p; }, { replace: true });
  const [offset, setOffset] = useState(0);
  // The page follows the group that opens: from the address, or as the next one.
  const [followed, setFollowed] = useState(null);
  const at = openId ? (data?.Cases ?? []).findIndex((g) => g.id === openId) : -1;
  if (openId !== followed && (!openId || at >= 0)) {
    setFollowed(openId);
    if (openId) setOffset(at - (at % PAGE_SIZE));
  }

  useEffect(() => {
    const line = lines.current[focusNext.current];
    if (!line) return;
    focusNext.current = null;
    line.focus();
    line.scrollIntoView?.({ block: "nearest" });
  }, [openId]);

  if (isLoading) return <Loader label="Loading groups" />;
  if (error) return <ErrorState error={error} onRetry={refetch} />;
  const groups = data.Cases;
  // Groups that were dealt with leave the list, and may take the last page with them.
  const from = Math.min(offset, Math.max(0, Math.ceil(groups.length / PAGE_SIZE) - 1) * PAGE_SIZE);
  const page = groups.slice(from, from + PAGE_SIZE);
  if (!groups.length) return <EmptyFlags kind={empty} />;
  const total = data.Lanes.reduce((n, l) => n + l.flags, 0);
  const ids = groups.filter((g) => g.id).map((g) => g.id);
  // After the open one, or from the top when it was the last.
  const nextId = [...ids.slice(ids.indexOf(openId) + 1), ...ids].find((id) => id !== openId);
  const goNext = () => { focusNext.current = nextId; show(nextId); };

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
            {page.filter((g) => g.lane === lane).map((g) => (
              <GroupLine key={g.id ? `g${g.id}` : `f${g.flagId}`} group={g} open={!!g.id && g.id === openId} now={now} tz={tz}
                onToggle={() => show(g.id === openId ? null : g.id)} lineRef={(el) => { lines.current[g.id] = el; }}>
                <OpenGroup key={g.id} id={g.id} hasNext={!!nextId} onNext={goNext} onFinished={nextId ? goNext : () => show(null)} />
              </GroupLine>
            ))}
          </ul>
        </section>
      ))}
      <Pager label="Pages of groups" offset={from} count={page.length} total={groups.length} onPage={(to) => { setOffset(to); onPage?.(); }} />
    </div>
  );
}
