import type { ReactNode } from "react";
import type { AreaFacts, Candidate, CollectArea, Collection } from "../../api/collectTypes";
import { CopyButton } from "../../components/CopyButton";
import { Chip } from "../../components/ui";
import { linkOf, messageFor, nextFor, reminderFor, SOURCES, stateText, STATES } from "../../lib/collect";
import { plural, when } from "../../labels";
import { NotMine } from "./NotMine";

/** Every health area with its person, how far they are, and the one thing to do next. The rest is in the panel. */
export function AreaTable({
  areas,
  collection,
  facts,
  candidates,
  lit,
  onLit,
  onPanel,
  onAnswer,
}: {
  areas: CollectArea[];
  collection: Collection;
  facts: ReadonlyMap<string, AreaFacts>;
  candidates: ReadonlyMap<string, Candidate[]>;
  lit: string | null;
  onLit: (id: string | null) => void;
  onPanel: (area: CollectArea) => void;
  onAnswer: (area: CollectArea) => void;
}) {
  return (
    <table className="t">
      <thead>
        <tr>
          <th>Health area</th>
          <th>How far</th>
          <th aria-label="What to do" />
        </tr>
      </thead>
      <tbody>
        {areas.map((a) => (
          <tr
            key={a.id}
            className={a.id === lit ? "lit" : ""}
            onMouseEnter={() => onLit(a.id)}
            onMouseLeave={() => onLit(null)}
          >
            <th scope="row">
              <button className="area-name" title="Person, link and numbers" onClick={() => onPanel(a)}>
                {a.boundary_name}
              </button>
              <Who area={a} known={candidates.get(a.boundary_code)?.length ?? 0} />
              <NotMine area={a} />
            </th>
            <td>
              <Chip tone={STATES[a.state].tone}>{stateText(a, collection)}</Chip>{" "}
              {a.is_late && <Chip tone="red">Late</Chip>}
              <span className="muted small block">{howFar(a, facts.get(a.boundary_code))}</span>
            </td>
            <td>{todo(a, collection, onPanel, onAnswer)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Who({ area, known }: { area: CollectArea; known: number }) {
  if (area.state === "nobody" && known === 0) return null; // the chip says it
  return (
    <span className="muted small light block">
      {area.state === "nobody"
        ? `${plural(known, "person", "people")} to choose from`
        : [area.person_name, area.person_source && SOURCES[area.person_source]].filter(Boolean).join(" · ")}
    </span>
  );
}

function howFar(area: CollectArea, facts: AreaFacts | undefined): string {
  if (area.submitted_at) return `Sent ${when(area.submitted_at)}`;
  if (area.villages_done !== null && facts) return `${area.villages_done} of ${plural(facts.villages, "village")}`;
  return "";
}

/** The one thing that helps this health area on. */
function todo(
  area: CollectArea,
  collection: Collection,
  onPanel: (area: CollectArea) => void,
  onAnswer: (area: CollectArea) => void,
): ReactNode {
  const { token } = area;
  switch (nextFor(area)) {
    case "look":
      return (
        <button className="s" onClick={() => onAnswer(area)}>
          Look at it
        </button>
      );
    case "choose":
      return (
        <button className="s" onClick={() => onPanel(area)}>
          Choose a person
        </button>
      );
    case "message":
      return (
        token && (
          <CopyButton text={messageFor({ ...area, token }, collection, linkOf(token))}>Copy the message</CopyButton>
        )
      );
    case "remind":
      return (
        token && (
          <CopyButton text={reminderFor({ ...area, token }, collection, linkOf(token))}>Copy a reminder</CopyButton>
        )
      );
    case "open":
      return (
        <button className="q" onClick={() => onPanel(area)}>
          Open
        </button>
      );
  }
}
