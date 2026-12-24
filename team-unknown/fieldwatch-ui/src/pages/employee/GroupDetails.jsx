// A group's own page (/groups/{id}), laid out like a flag's page. Left: why the flags are
// together, and the flags. Right, always in view: one decision for every flag left ticked.

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Button, Card, ErrorState, Loader, Notice, SeverityTag, StatusTag, useToast } from "../../components/ui.jsx";
import { StepTrack } from "../../components/FlagCard.jsx";
import { lastView, range, who } from "../../components/FlagGroups.jsx";
import { GroupDialog } from "../../components/GroupDialog.jsx";
import { ENGINE_NEEDS, NO_DETAILS } from "../../components/TransitionDialog.jsx";
import { FieldWatchService as S } from "../../services/fieldwatch/FieldWatchService.js";
import { useSession } from "../../components/Shell.jsx";
import { useAreaName, useCampaignNow, useGroup, useGroupDecision, useGroups } from "../../hooks/fieldwatch/index.js";
import { ACTIONS, ACTION_FROM, ACTION_ORDER, CONTEXT_FIELDS, FINAL_STATUSES, RULE_INFO } from "../../utils/constants.js";
import { formatDate, formatDateTime, plural, timerFor } from "../../utils/format.js";
import "../../styles/groups.css";

const ASK = {
  START_REVIEW: ["Look at these flags", "Compare the numbers with the possible innocent reason. If they still look unusual, start the review."],
  CLOSE: [ACTIONS.CLOSE.ask, "Close the flags when you know how it turned out."],
  DISMISS: ["Are they false alarms?", "You can dismiss these flags with a reason."],
};
const DONE = { START_REVIEW: "Review started on", CONFIRM: "Validated", RECORD_ACTION: "Action recorded on", CLOSE: "Closed", DISMISS: "Dismissed" };
const SKIPPED = {
  CHANGED: "changed while you were looking",
  MOVE_NOT_ALLOWED: "not at this step",
  NOT_ESCALATED: "not with your level",
  NOT_IN_CASE: "no longer in this group",
};
const isFinal = (f) => FINAL_STATUSES.includes(f.status);

function whyTogether(g) {
  if (g.kind === "WORKER") return "Several flags of one worker in the same area.";
  return `The same rule, area and day (${formatDate(g.day)}), for several workers.`;
}

/**
 * The context for a step saved without the text the engine needs (`field`). One text is saved on all the flags,
 * so NO_DETAILS is sent only when none has a text of its own, and nothing is sent when all have one.
 */
async function withoutText(field, flags, context) {
  const written = [];
  for (let i = 0; i < flags.length; i += 50) written.push(...(await S.flagsInFull(flags.slice(i, i + 50).map((f) => f.id))).filter((f) => f.context?.[field]?.trim()));
  if (!written.length) return { ...context, [field]: NO_DETAILS };
  if (written.length === flags.length) return context;
  const one = written.length === 1;
  throw new Error(`“${CONTEXT_FIELDS[field]}” is already written on ${plural(written.length, "flag")} of these. Write one for all of them, or do this step for ${one ? "that flag" : "those flags"} on ${one ? "its" : "their"} own page first.`);
}

/** The step the group is at. A finished group is dismissed only when all of its flags are. */
const stepOf = (g) => (g.status !== "FINISHED" ? g.status : g.flags.every((f) => f.status === "DISMISSED") ? "DISMISSED" : "CLOSED");

/** One flag of the group. The box only ticks; the rest of the row is the link to the flag's page. A flag the user may not decide on has no box.
    In a group of several workers the row names the worker; the rule is the same for all and is in the heading. */
function FlagTick({ flag, groupId, showWorker, ticked, onTick }) {
  const unit = RULE_INFO[flag.ruleId]?.unit || "";
  return (
    <li>
      {flag.canAct ? (
        <input type="checkbox" checked={ticked} onChange={(e) => onTick(e.target.checked)} aria-label={`Keep flag #${flag.id} in the group`} />
      ) : <span aria-hidden="true" />}
      <span>
        <Link className="open-flag" to={`/flags/${flag.id}`} state={{ group: groupId }} aria-label={`Open flag #${flag.id}`}>#{flag.id}</Link>{" "}
        {showWorker && flag.workerRef
          ? <span className="fw-small" title={flag.workerRef}>Worker {flag.workerName || flag.workerRef}</span>
          : <span className="fw-small fw-muted">{flag.title}</span>}
        {!flag.canAct && !isFinal(flag) && <> <span className="fw-tag readonly">Read only</span></>}
      </span>
      <span className="fw-small fw-num" title={unit}>{flag.measured} <span className="fw-muted">limit {flag.threshold}</span></span>
      <StatusTag status={flag.status} />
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

/** The group after this one in the list, or the first when this was the last. */
function useNextGroup(id) {
  const groups = useGroups("", true);
  const ids = (groups.data?.Cases ?? []).filter((g) => g.id).map((g) => g.id);
  return [...ids.slice(ids.indexOf(id) + 1), ...ids].find((x) => x !== id);
}

function Group({ group, tz, now }) {
  const decision = useGroupDecision();
  const nameOf = useAreaName();
  const toast = useToast();
  const heading = useRef(null);
  const nextId = useNextGroup(group.id);
  const [out, setOut] = useUnticked(group.id);
  const [all, setAll] = useState(out.size > 0);
  const [action, setAction] = useState(null); // the step whose dialog is open
  const [skipped, setSkipped] = useState([]);

  const open = group.flags.filter((f) => !isFinal(f));
  const finished = !open.length;
  const flags = finished ? group.flags : open;
  const sample = finished ? flags : flags.filter((f) => group.sample?.includes(f.id));
  const partly = sample.length < flags.length;
  const kept = open.filter((f) => f.canAct && !out.has(f.id));
  const ready = (step) => kept.filter((f) => ACTION_FROM[step].includes(f.status)); // the flags a step can be saved for
  const locked = open.filter((f) => !f.canAct).length;
  const passed = open.filter((f) => f.passedOn).length; // of the locked ones, those escalated past the user
  const takeOut = open.filter((f) => out.has(f.id)).map((f) => f.id);
  const actions = ACTION_ORDER.filter((a) => group.allowedActions.includes(a));
  const [ask, help] = actions[0] ? ASK[actions[0]] ?? [ACTIONS[actions[0]].ask, ACTIONS[actions[0]].askHelp] : [finished ? "This group is finished" : passed === open.length ? "No longer yours to decide" : "Nothing for you to do yet"];
  const timer = timerFor(group, now, tz);
  const late = timer?.tone === "overdue";
  const due = group.status === "NEW" && group.ackDueAt ? ["Start by", group.ackDueAt] : ["Close by", group.closeDueAt];

  const tick = (flag, on) => {
    const next = new Set(out);
    if (on) next.delete(flag.id); else next.add(flag.id);
    setOut(next);
  };

  const decide = async (step, notChecked) => {
    const flags = ready(step.workflow.action);
    const needed = ENGINE_NEEDS[step.workflow.action];
    const context = needed && !step.context?.[needed] ? await withoutText(needed, flags, step.context) : step.context;
    const result = await decision.mutateAsync({ group, flags, takeOut, ...step, context });
    const parts = [`${DONE[step.workflow.action]} ${plural(result.Decided.length, "flag")}.`];
    if (result.TakenOut.length) parts.push(`${plural(result.TakenOut.length, "flag")} taken out and still open.`);
    if (notChecked) parts.push(`Your comments were not checked: ${notChecked}`);
    toast(parts.join(" "), "success");
    setSkipped(result.Skipped);
    setOut(new Set());
    setAction(null);
    heading.current?.focus(); // the button is gone; the heading now names the next step
  };
  const start = () => decide({ workflow: { action: "START_REVIEW" } }).catch(() => {}); // decision.error shows below

  return (
    <>
      <div className="fw-flag-head">
        <h1>{group.title}</h1>
        <ul className="fw-flag-meta" aria-label="Group at a glance">
          <li className="fw-tags">
            <SeverityTag severity={group.severity} />
            {group.escalated && <span className="fw-tag escalated">Escalated</span>}
          </li>
          <li><b>{plural(flags.length, finished ? "flag" : "open flag")}</b></li>
          <li>Area <b title={group.areaPath}>{nameOf(group.areaPath)}</b></li>
          {!finished && <li><b>{who(group)}</b></li>}
          {range(group) && <li>Measured <b>{range(group)}</b>, limit <b>{group.threshold}</b></li>}
        </ul>
      </div>
      <Card className="fw-track">
        <StepTrack status={stepOf(group)} />
      </Card>
      <div className="fw-detail">
        <div>
          <Card className="fw-lead" aria-labelledby="why-h">
            <h2 id="why-h" className="fw-section-title">Why these are together</h2>
            <div className="fw-flagcard">
              <p className="explain">{whyTogether(group)}</p>
              <p>Looking alike does not prove they have the same cause.</p>
              {group.innocentReason && <p className="innocent"><b>Possible innocent reason:</b> {group.innocentReason}</p>}
            </div>
          </Card>
          <Card aria-labelledby="flags-h">
            <h2 id="flags-h" className="fw-section-title">{all || !partly ? `All ${plural(flags.length, "flag")}` : `Look at these ${sample.length} of ${flags.length} first`}</h2>
            <p className="fw-small fw-muted">
              {!all && partly && "From the highest to the lowest value. "}
              {locked < open.length && "Untick a flag that does not belong here. It leaves the group with your decision and stays open. "}
              {locked > 0 && locked < open.length && `${plural(locked, "flag")} marked Read only ${locked === 1 ? "is" : "are"} ${passed === locked ? "now with a higher level" : passed ? "with another level" : "not escalated to your level"}, so your decision leaves ${locked === 1 ? "it" : "them"} as before.`}
            </p>
            <ul className="fw-group-flags">
              {(all ? flags : sample).map((f) => <FlagTick key={f.id} flag={f} groupId={group.id} showWorker={group.kind === "AREA"} ticked={f.canAct && !out.has(f.id)} onTick={(on) => tick(f, on)} />)}
            </ul>
            {partly && <Button variation="link" size="small" label={all ? "Show only the sample" : `Show all ${flags.length} flags`} onClick={() => setAll(!all)} />}
          </Card>
        </div>
        <div className="side">
          <Card className="fw-lead fw-next-card">
            <div className={`fw-next ${finished ? "done" : ""}`}>
              <h2 ref={heading} tabIndex={-1}>{ask}</h2>
              {timer && <p className={`due ${late ? "late" : ""}`}>{late ? timer.text : `${due[0]} ${formatDateTime(due[1], tz)}`}</p>}
              {help && <p className="help">{help}{actions[0] !== "DISMISS" && actions.includes("DISMISS") && " Dismiss them if there is an innocent reason."}</p>}
              {!actions.length && !finished && <Notice tone="info" title="Read only">{passed === open.length ? "These flags were escalated to a higher level. You can read them, but no longer change them."
                : passed ? "These flags are with another level now. You can read them, but not change them."
                  : "These flags have not been escalated to your level. You can read them, and act on them once they are."}</Notice>}
              {skipped.length > 0 && (
                <Notice tone="warn" title={`${plural(skipped.length, "flag")} left as before`}>
                  {skipped.map((s) => `#${s.id}: ${SKIPPED[s.reason] || s.reason}`).join(" · ")}
                </Notice>
              )}
              {decision.error && !action && <Notice tone="error">{decision.error.message}</Notice>}
              {actions.length > 0 && (
                <div className="fw-next-foot">
                  {actions.map((a, i) => (
                    <Button key={a} variation={i === 0 ? "primary" : "secondary"} disabled={!ready(a).length || decision.isPending}
                      label={`${ACTIONS[a].label} (${ready(a).length})`} onClick={a === "START_REVIEW" ? start : () => setAction(a)} />
                  ))}
                </div>
              )}
              {takeOut.length > 0 && <p className="fw-small fw-muted fw-mt">{plural(takeOut.length, "flag")} will be taken out</p>}
              {nextId && <p className="fw-mt"><Link to={`/groups/${nextId}`}>Next group</Link></p>}
            </div>
          </Card>
        </div>
      </div>
      {action && createPortal(
        <GroupDialog group={group} tz={tz} action={action} count={ready(action).length} sampleSize={sample.length} needsSample={action === "DISMISS" && ready(action).length >= group.sampleFrom}
          onSave={decide} onClose={() => setAction(null)} />, document.body)}
    </>
  );
}

export default function GroupDetails() {
  const id = Number(useParams().id) || 0;
  const { me, tz } = useSession();
  useEffect(() => { lastView[me.userId] = "grouped"; }, [me.userId]); // Back goes to the groups, also after a reload here
  const now = useCampaignNow();
  const { data: group, error, isLoading, refetch } = useGroup(id);
  if (isLoading) return <Loader label="Loading group" />;
  if (error) return <ErrorState error={error} onRetry={refetch} />;
  if (!group?.flags) return <Notice tone="info" title="Nothing to show">This group does not exist, or has no flags in your areas. <Link to="/">Go to your flags</Link></Notice>;
  return <Group key={id} group={group} tz={tz} now={now} />;
}
