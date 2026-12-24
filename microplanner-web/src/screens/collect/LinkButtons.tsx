import { collectApi } from "../../api/collect";
import type { CollectArea, Collection } from "../../api/collectTypes";
import type { Microplan } from "../../api/types";
import { CopyButton } from "../../components/CopyButton";
import { linkOf, messageFor, reminderFor, STATES } from "../../lib/collect";

/** What the planner can do with the link of one health area. */
export function LinkButtons({
  plan,
  area,
  collection,
  busy,
  onChange,
}: {
  plan: Microplan;
  area: CollectArea;
  collection: Collection;
  busy: boolean;
  /** Do this, then show what is there now. */
  onChange: (change: () => Promise<CollectArea>) => void;
}) {
  const { token } = area;
  const link = token ? linkOf(token) : null;
  // Accepted or waiting for the planner: there is nothing to remind anybody of.
  const canRemind = STATES[area.state].group === "not_started" || STATES[area.state].group === "filling_in";
  const newLink = (isOn: boolean) => onChange(() => collectApi.newLink(plan.id, area.id, isOn));
  return (
    <div className="row tight">
      {link && token && (
        <>
          <CopyButton text={messageFor({ ...area, token }, collection, link)}>Copy the message</CopyButton>
          {canRemind && area.state !== "link_ready" && (
            <CopyButton text={reminderFor({ ...area, token }, collection, link)}>Copy a reminder</CopyButton>
          )}
          <a href={link} target="_blank" rel="noreferrer">
            Open the form
          </a>
          <button className="q" disabled={busy} onClick={() => newLink(false)}>
            Switch off
          </button>
        </>
      )}
      {(link || area.state === "link_off") && (
        <button className="q" disabled={busy} title="The old link stops working" onClick={() => newLink(true)}>
          New link
        </button>
      )}
      {!link && area.state !== "link_off" && <span className="muted">—</span>}
    </div>
  );
}
