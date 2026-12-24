// What the console may say about one tool: `x` is the last comparison of its settings, `y` the last test with questions, `policy` the number of today's rules.
/** Was the test made with other rules than today's? Then its answers prove nothing about today, neither right nor wrong. */
export const isOld = (y, policy) => Boolean(y) && y.policy !== policy;
export function toolState(x, y, policy) {
  const differ = x?.changes.filter((z) => z.do !== "report").length ?? 0, look = x ? x.changes.length - differ : 0, old = isOld(y, policy);
  const state = differ ? "wrong" : !x || !y ? "unknown" : x.down ? "down" : old ? "old" : y.down ? "down" : y.failed ? "wrong" : look ? "look" : "ok";
  return { state, differ, look, old };
}
