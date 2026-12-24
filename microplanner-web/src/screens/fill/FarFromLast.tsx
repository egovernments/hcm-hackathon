import type { AskedVillage, Values } from "../../api/collectTypes";
import { farFromLast } from "../../lib/answers";
import { formatNumber } from "../../labels";

/** Only after a number was typed: the number of last campaign must not be the answer of this one. */
export function FarFromLast({
  values,
  village,
  warningPercent,
}: {
  values: Values;
  village: AskedVillage;
  warningPercent: number;
}) {
  const far = farFromLast(values, village, warningPercent);
  if (!far) return null;
  return (
    <span className="far">
      {formatNumber(village.last_people)} people in the last campaign: {far.percent}% {far.more ? "more" : "fewer"} now.
      Please check.
    </span>
  );
}
