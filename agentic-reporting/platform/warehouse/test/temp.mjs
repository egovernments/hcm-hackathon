// Temporary ClickHouse accounts for tests. Never hcm_: platform/access treats that prefix as its own people.
// Three ways out, so none stays: removed when the test ends (also when it fails or is stopped), removed at the next start, and it stops working by itself after 15 minutes.
import { ch, rows } from "../ch.mjs";
export const until = () => `VALID UNTIL '${new Date(Date.now() + 15 * 60_000).toISOString().slice(0, 19)}+00:00'`;
export async function sweep(prefix, more = async () => {}) {
  if (!prefix.startsWith("test_")) throw new Error("temporary accounts start with test_");
  const errors = [], attempt = async (f) => { try { await f(); } catch (e) { errors.push(e); } };
  await attempt(more);
  for (const [u] of (await rows(`SELECT name FROM system.users WHERE startsWith(name, '${prefix}')`)).data) await attempt(() => ch(`DROP USER IF EXISTS \`${u}\``));
  if (errors.length) throw errors[0];
}
export const onStop = (clean) => { for (const s of ["SIGINT", "SIGTERM"]) process.once(s, () => clean().catch(() => {}).finally(() => process.exit(1))); };
