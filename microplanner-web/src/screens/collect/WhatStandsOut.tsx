import type { AreaAnswer, Round } from "../../api/collectTypes";
import { farFromLast, isAtDepot, NAME } from "../../lib/answers";
import { namesOutside } from "../../lib/healthArea";
import { plural } from "../../labels";

/** What is unusual in an answer. Only somebody who still decides is asked to look at it. */
export function WhatStandsOut({ answer, round, toDecide }: { answer: AreaAnswer; round: Round; toDecide: boolean }) {
  const { sites, villages, new_villages, empty } = round.answers;
  const name = answer.area.boundary_name;
  const far = answer.villages.filter((v) => farFromLast(villages[v.code], v, answer.warning_percent));
  const outside = namesOutside(round.answers, answer.villages, { name, outline: answer.outline });
  const nobody = answer.villages.filter((v) => empty.includes(v.code)).map((v) => v.name);
  const atDepot = sites.filter(isAtDepot).map((s) => String(s[NAME]));
  const points = [
    ...(far.length ? [`Very different from the last campaign: ${far.map((v) => v.name).join(", ")}.`] : []),
    ...(new_villages.length
      ? [
          `${plural(new_villages.length, "village")} HCM does not have: ${new_villages.map((v) => String(v.name)).join(", ")}.`,
        ]
      : []),
    ...(outside.length ? [`Outside ${name} on HCM's map: ${outside.join(", ")}.`] : []),
    ...(atDepot.length ? [`0 km from the depot, so transport costs nothing: ${atDepot.join(", ")}.`] : []),
    ...(nobody.length ? [`Nobody lives in: ${nobody.join(", ")}.`] : []),
  ];
  if (!points.length)
    return toDecide ? (
      <p className="note ok">Every village is answered, and no number is far from the last campaign.</p>
    ) : null;
  return (
    <div className={toDecide ? "note" : "gap-above-lg"}>
      <strong>{toDecide ? "Look at these first" : "What stands out in this answer"}</strong>
      <ul className="list">
        {points.map((p) => (
          <li key={p}>{p}</li>
        ))}
      </ul>
    </div>
  );
}
