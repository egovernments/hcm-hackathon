import { collectApi } from "../../api/collect";
import type { AreaFacts, Candidate, CollectArea, Collection } from "../../api/collectTypes";
import type { Microplan } from "../../api/types";
import { Drawer } from "../../components/Drawer";
import { Chip, ErrorNote, useAction } from "../../components/ui";
import { stateText, STATES } from "../../lib/collect";
import { AreaNumbers } from "./AreaNumbers";
import { LinkButtons } from "./LinkButtons";
import { NobodyCanAnswer } from "./NobodyCanAnswer";
import { NotMine } from "./NotMine";
import { PersonChooser } from "./PersonChooser";

/** One health area, without leaving the answers: its person, the link, how far they are, and the way to the answer. */
export function AreaPanel({
  plan,
  area,
  collection,
  facts,
  candidates,
  onChange,
  onOpenAnswer,
  onClose,
}: {
  plan: Microplan;
  area: CollectArea;
  collection: Collection;
  facts: AreaFacts | undefined;
  /** Who could answer here. */
  candidates: Candidate[];
  onChange: () => Promise<void>;
  onOpenAnswer: () => void;
  onClose: () => void;
}) {
  const action = useAction();
  const run = async (change: () => Promise<CollectArea>) => {
    if (await action.run(change)) await onChange();
  };
  return (
    <Drawer label={area.boundary_name} heading="Health area" onClose={onClose}>
      <h2 className="flush">{area.boundary_name}</h2>
      <p>
        <Chip tone={STATES[area.state].tone}>{stateText(area, collection)}</Chip>{" "}
        {area.is_late && <Chip tone="red">Late</Chip>}
      </p>
      {area.submitted_at && (
        <button className={area.state === "submitted" ? "b spaced" : "s spaced"} onClick={onOpenAnswer}>
          {area.state === "submitted" ? "Look at the answer" : "See the answer"}
        </button>
      )}
      <AreaNumbers area={area} facts={facts} />
      <h3 className="gap-above-lg">Person</h3>
      <NotMine area={area} />
      <PersonChooser
        key={`${area.person_name} ${area.person_hcm_id} ${area.said_not_mine}`} // closes when it is saved
        {...{ area, candidates }}
        busy={action.busy}
        onChoose={(choice) => void run(() => collectApi.setPerson(plan.id, area.id, choice))}
      />
      <h3 className="gap-above-lg">Link</h3>
      {area.state === "nobody" ? (
        <p className="muted">Choose a person first.</p>
      ) : (
        <>
          <NobodyCanAnswer plan={plan} collection={collection} />
          {collection.links_are_ready && (
            <LinkButtons
              plan={plan}
              area={area}
              collection={collection}
              busy={action.busy}
              onChange={(change) => void run(change)}
            />
          )}
        </>
      )}
      <ErrorNote error={action.error} />
    </Drawer>
  );
}
