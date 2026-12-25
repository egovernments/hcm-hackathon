// How this service is set up. What each role may do and see is NOT here: it is in platform/access/policy.yaml, read through rules.mjs.
export const SETTINGS = {
  // "both": a Keycloak token, or else the simulated X-Demo-Role header. "token": tokens only. "header": the simulation only.
  signIn: signInFrom(process.env.SHARE_SIGN_IN),
  audience: "share",        // a token must be meant for this tool
  dataTenant: "ng.state",   // whose records the data service holds. It has no tenant split, so people of another tenant get no numbers
  // "on": scheduled runs of signed-in people ask with a signed ticket for each reader. "off" serves them as before.
  tickets: { on: (process.env.SHARE_TICKETS ?? "on") === "on", kid: "share-1", file: new URL("./state/keys/ticket-share-1.pem", import.meta.url) },
  chatKey: new URL("./state/keys/chat.key", import.meta.url), // the AI chat's own key, for what it refused
  bridgeKey: new URL("./state/keys/bridge.key", import.meta.url), // what the bridge to Superset shows when it writes in the activity list
  engineKey: new URL("./state/keys/engine.key", import.meta.url), // the event engine's own key, for emails to our people (fromengine.mjs). Without the file nobody gets in
  liveTexts: process.env.SHARE_LIVE_TEXTS === "on", // sentences with live figures that somebody rewrote. Off until the report page and the files can show them too
  askTyped: process.env.SHARE_ASK_TYPED !== "off", // before a typed number goes to somebody who sees less than its writer, ask the writer (wording.mjs, mustHaveAsked)
  // What this copy says about its data in every message, and whether its messages quote figures. Without a label: the made-up campaign.
  label: process.env.SHARE_LABEL || null, mailFigures: process.env.SHARE_MAIL_FIGURES !== "off",
  connected: ["email"], // email goes to our test inbox. WhatsApp and SMS have no service behind them: they can be previewed, not sent or scheduled
  // Copies to real addresses. Off; the file, mode 600, holds the provider's key and the whole list of who may get one (outgoing.mjs).
  outgoing: { on: process.env.SHARE_OUTGOING === "on", file: new URL("./state/keys/outgoing.json", import.meta.url) },
  auditLog: process.env.AUDIT_LOG || new URL("../../platform/access/state/asked", import.meta.url).pathname, // the data service's record of questions and SQL (audit/log.mjs). Only read here
  auditSql: (process.env.SHARE_AUDIT_SQL ?? "analyst").split(",").map((r) => r.trim()), // the one place that says which roles read the SQL of their own questions. Partners never (audit/log.mjs)
  auditDemo: process.env.SHARE_AUDIT_DEMO === "on", // for a trial: lines asked with only a role header count as that person's own
  peopleKeptSeconds: 60,    // how old the list of people may be when someone shares. A scheduled run asks again (5 seconds at most)
};
// A place is its path of names: "State|LGA|Ward|Facility|Community". The names are made up, like the data.
// The simulation only: the area the demo partner supports, and an outside address with it.
export const PARTNER_AREA = "Zemebodor";

/** Demo roles are on only when somebody says so, in exactly these words. A missing or unclear setting means real sign-in only. */
export function signInFrom(said, log = console.error) {
  if (["both", "token", "header"].includes(said)) return said;
  log(`SHARE_SIGN_IN is ${said === undefined ? "missing" : "not one of both, token, header"}: demo roles are off.`); return "token";
}
