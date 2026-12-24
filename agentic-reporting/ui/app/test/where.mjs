// Where a test may work: only on a copy that somebody named. These tests save, share and send. One run without addresses once fell back to the app that
// people were using and left emails and an approved template there, so there is no default, and the usual ports are refused even when they are named.
const LIVE = new Map([[8515, "the live sharing service"], [8516, "live's test mailbox"], [8517, "the live Superset"], [8518, "the live app"], [8540, "the live Report setup"], [8564, "the live app behind the public door"]]);
const HERE = /^(localhost|127(\.\d+){3}|\[::1\])$/, EXAMPLE = { APP: "http://127.0.0.1:18838/", SHARE_AT: "http://127.0.0.1:18837", MAIL_AT: "http://127.0.0.1:8556", TRUTH: "http://127.0.0.1:8535" }; // TRUTH, the data service, is only read

/** Why a test can't work there, or null. */
export function notThere(name, value) {
  if (!value) return `${name} is not set. Name the copy to test, such as ${name}=${EXAMPLE[name] ?? "http://127.0.0.1:18838"}.`;
  let u; try { u = new URL(value); } catch { return `${name}=${value} is not an address.`; }
  if (!HERE.test(u.hostname)) return `${name}=${value} is not on this machine. Tests never run on a public address.`;
  const live = LIVE.get(Number(u.port)); return live ? `${name}=${value} is ${live}. Tests save and send, so they only run on a copy.` : !u.port ? `${name}=${value} names no port.` : null;
}
/** The address in this variable. Without a good one, nothing starts. */
export function place(name, env = process.env) {
  const why = notThere(name, env[name]); if (why) { console.error(`Nothing was started: ${why}`); process.exit(2); }
  return env[name];
}
