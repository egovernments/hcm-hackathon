// The open issues grouped by kind, with one answer for a whole kind ("Accept all", "Reject all"). After a build
// there can be about 90 cards; most kinds are the same question many times. The rules are in lib/issues.ts.

import { useState } from "react";
import { api } from "../../api/client";
import type { EditFix, Issue, Location } from "../../api/types";
import { ReasonForm } from "../../components/ReasonForm";
import { Chip, ErrorNote, useAction } from "../../components/ui";
import {
  canAcceptAll,
  canRejectAll,
  changesTotals,
  ruleLabel,
  severityTone,
  type Decision,
  type IssueGroup,
} from "../../lib/issues";
import { plural } from "../../labels";
import { ShowMore, useShown } from "./Filters";
import { IssueCard } from "./IssueCard";

const OPEN_UP_TO = 3; // a kind with more cards starts closed

export interface IssueGroupsProps {
  planId: string;
  groups: IssueGroup[];
  sites: Location[];
  villages: Location[];
  vehicles: string[];
  editable: boolean;
  busy: boolean;
  onDecide: (issue: Issue, decision: Decision, note?: string, edit?: EditFix) => Promise<void>;
  /** After a whole kind was decided: what happened, in words. */
  onChanged: (what: string) => Promise<void>;
}

export function IssueGroups(props: IssueGroupsProps) {
  return (
    <>
      {props.groups.map((group) => (
        <GroupCard key={group.rule} group={group} {...props} />
      ))}
    </>
  );
}

function GroupCard({
  group,
  planId,
  sites,
  villages,
  vehicles,
  editable,
  busy,
  onDecide,
  onChanged,
}: IssueGroupsProps & { group: IssueGroup }) {
  const [open, setOpen] = useState(group.issues.length <= OPEN_UP_TO);
  const [asking, setAsking] = useState<"accepted" | "rejected" | null>(null);
  const [shown, more] = useShown(25, group.issues.map((i) => i.id).join());
  const action = useAction();
  const label = ruleLabel(group.rule);
  const count = group.issues.length;
  const worst = group.issues.find((i) => i.severity === "blocking") ?? group.issues[0];
  const acceptAll = editable && count > 1 && canAcceptAll(group);
  const rejectAll = editable && count > 1 && canRejectAll(group);

  const decideAll = async (decision: "accepted" | "rejected", note?: string) => {
    const result = await action.run(() => api.decideAll(planId, group.rule, decision, note));
    if (!result) return;
    setAsking(null);
    const word = decision === "accepted" ? "Accepted" : "Rejected";
    await onChanged(`${word} ${plural(result.decided, "suggestion")}: ${label}`);
  };

  return (
    <div className="c issue-group">
      <div className="row tight">
        <button className="row tight grow group-head" aria-expanded={open} onClick={() => setOpen(!open)}>
          {worst && <Chip tone={severityTone(worst)}>{count}</Chip>}
          <strong className="grow">{label}</strong>
          <span className="link">{open ? "Hide" : "Show"}</span>
        </button>
      </div>
      {(acceptAll || rejectAll) && !asking && (
        <div className="row tight gap-above">
          {acceptAll && (
            <button
              className="s small"
              disabled={busy || action.busy}
              onClick={() => (changesTotals(group.rule) ? setAsking("accepted") : void decideAll("accepted"))}
            >
              Accept all {count}
            </button>
          )}
          {rejectAll && (
            <button className="q small" disabled={busy || action.busy} onClick={() => setAsking("rejected")}>
              Reject all
            </button>
          )}
        </div>
      )}
      {asking === "accepted" && (
        <div className="note gap-above rise">
          <strong>This changes the totals of the plan.</strong> Accept all {plural(count, "suggestion")} of “{label}”?
          <div className="row tight gap-above">
            <button className="b" disabled={action.busy} onClick={() => void decideAll("accepted")}>
              Accept all {count}
            </button>
            <button className="q" onClick={() => setAsking(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {asking === "rejected" && (
        <div className="gap-above">
          <ReasonForm
            optional
            multiline
            placeholder={`Why reject all ${count}? (helps the next planner)`}
            submitLabel={`Reject all ${count}`}
            busy={action.busy}
            onSubmit={(note) => decideAll("rejected", note)}
            onCancel={() => setAsking(null)}
          />
        </div>
      )}
      <ErrorNote error={action.error} />
      {open && (
        <div className="stack gap-above">
          {group.issues.slice(0, shown).map((issue) => (
            <IssueCard
              key={issue.id}
              issue={issue}
              sites={sites}
              villages={villages}
              vehicles={vehicles}
              busy={busy || action.busy || !editable}
              onDecide={(decision, note, edit) => onDecide(issue, decision, note, edit)}
            />
          ))}
          <ShowMore shown={shown} total={count} onMore={more} noun="thing" />
        </div>
      )}
    </div>
  );
}
