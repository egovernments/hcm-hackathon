// The SQL behind an answer. Which roles may read it is the policy's `see_sql`; the data server behind this door decides by other signs, so it is looked at again here.
import { canDo } from "../lib/policy.mjs";

/** An explanation without its statement for whoever may not read it. It only ever takes away: a role that gets no statement from the data server gets none here either. */
export function withoutStatement(P, who, answer) {
  if (canDo(P, who, "see_sql").ok) return answer;
  const { sql, native, ...rest } = answer;
  return rest;
}
