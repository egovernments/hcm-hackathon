import type { Collection } from "../../api/collectTypes";
import type { Microplan } from "../../api/types";
import { whatIsMissing } from "../../lib/collect";
import { go } from "../../route";

/** Why there are no links yet. Nothing once there are. */
export function NobodyCanAnswer({ plan, collection }: { plan: Microplan; collection: Collection }) {
  const missing = whatIsMissing(collection);
  if (!missing) return null;
  if (missing === "deadline")
    return <p className="note flush">The link comes when you choose the day to answer by, above the list.</p>;
  return (
    <p className="note flush">
      <strong>The form is not finished.</strong> You can choose the people already; their links come when the form is
      finished.{" "}
      <button className="q" onClick={() => go({ page: "plan", id: plan.id, step: "form" })}>
        Go to the form
      </button>
    </p>
  );
}
