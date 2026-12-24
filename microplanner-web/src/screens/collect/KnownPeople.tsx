import { collectApi } from "../../api/collect";
import type { Candidate, CollectArea, Collection } from "../../api/collectTypes";
import type { Microplan } from "../../api/types";
import { ErrorNote, useAction } from "../../components/ui";
import { canBeFilledIn } from "../../lib/collect";
import { plural } from "../../labels";

/** HCM or an earlier plan knows somebody for health areas that have nobody: one click fills them in. */
export function KnownPeople({
  plan,
  areas,
  candidates,
  onFilled,
}: {
  plan: Microplan;
  areas: CollectArea[];
  candidates: ReadonlyMap<string, Candidate[]>;
  onFilled: (collection: Collection) => void;
}) {
  const action = useAction();
  const known = areas.filter((a) => canBeFilledIn(a, candidates)).length;
  if (known === 0) return null;
  const fill = async () => {
    const filled = await action.run(() => collectApi.fillPeople(plan.id));
    if (filled) onFilled(filled);
  };
  return (
    <div className="spaced">
      <div className="note info row">
        <span className="grow">We know who works in {plural(known, "health area")} without a person.</span>
        <button className="s" disabled={action.busy} onClick={() => void fill()}>
          Fill {known === 1 ? "it" : "them"} in
        </button>
      </div>
      <ErrorNote error={action.error} />
    </div>
  );
}
