import type { AreaFacts, CollectArea, Collection } from "../../api/collectTypes";
import { Chip } from "../../components/ui";
import { stateText, STATES } from "../../lib/collect";
import { AreaNumbers } from "./AreaNumbers";

/** What the map shows about the health area under the mouse. */
export function AreaCard({
  area,
  collection,
  facts,
}: {
  area: CollectArea;
  collection: Collection;
  facts: AreaFacts | undefined;
}) {
  return (
    <>
      <div className="row tight">
        <strong className="grow">{area.boundary_name}</strong>
        <Chip tone={STATES[area.state].tone}>{stateText(area, collection)}</Chip>
        {area.is_late && <Chip tone="red">Late</Chip>}
      </div>
      <div className="muted small">{area.person_name ?? "No person chosen"}</div>
      <AreaNumbers area={area} facts={facts} />
      <div className="link small">Click to open</div>
    </>
  );
}
