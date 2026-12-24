import type { CollectArea } from "../../api/collectTypes";

/** The person says that somebody else has to answer. */
export function NotMine({ area }: { area: CollectArea }) {
  if (!area.said_not_mine) return null;
  return <span className="far">Says: this is not my area{area.not_mine_note && <>. “{area.not_mine_note}”</>}</span>;
}
