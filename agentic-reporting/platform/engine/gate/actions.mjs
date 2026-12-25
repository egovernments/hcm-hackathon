// The list of actions, checked once at the start. An action that isn't in it doesn't exist.
import { join } from "node:path";
import Ajv from "ajv";
import { readYaml } from "./yaml.mjs";

export const LEVELS = ["never", "log", "alert", "ask", "act"];
export const AUDIENCES = ["area_staff", "outside_area", "partner", "public", "hcm"];
export const CONNECTORS = ["sms", "whatsapp", "call", "email", "hcm"];
const ajv = new Ajv({ allErrors: true, strict: false });

/** -> { get(id), list(), rights }. `knows(policyAction)` says whether the access policy has it; without it the engine doesn't start. */
export function loadActions({ file = join(import.meta.dirname, "actions.yaml"), knows }) {
  const { data } = readYaml(file), problems = [], actions = new Map();
  for (const [id, a] of Object.entries(data.actions)) {
    const say = (t) => problems.push(`${id}: ${t}`);
    if (!LEVELS.includes(a.max_level)) say(`unknown level "${a.max_level}"`);
    if (a.on_our_page !== undefined && !LEVELS.includes(a.on_our_page)) say(`unknown level "${a.on_our_page}"`);
    if (!AUDIENCES.includes(a.audience)) say(`unknown audience "${a.audience}"`);
    if (![...CONNECTORS, "recipient", "none"].includes(a.connector)) say(`unknown connector "${a.connector}"`);
    if (typeof a.reversible !== "boolean" || !(a.ask_expires_minutes > 0) || !a.label) say("label, reversible and ask_expires_minutes are needed");
    if (a.max_level !== "never" && !knows(a.policy_action)) say(`policy_action "${a.policy_action}" is not in the access policy`);
    const reaches = Object.hasOwn(a.input.properties, "to");
    if (reaches && !(Array.isArray(a.recipients) && a.recipients.length)) say("an action that reaches somebody needs `recipients`");
    if (a.recipients_in !== undefined && a.recipients_in !== "own_area") say(`unknown recipients_in "${a.recipients_in}"`);
    let check;
    try { check = ajv.compile(a.input); } catch (e) { say(`input is no JSON schema (${e.message})`); continue; }
    actions.set(id, { id, ...a, reaches,
      /** Problems of an input, without repeating what stood in it. */
      problems: (input) => (check(input) ? [] : check.errors.map((e) => `${e.instancePath.slice(1).replaceAll("/", " > ") || "input"} ${e.message}`)) });
  }
  if (problems.length) throw new Error(`actions.yaml can't be used:\n- ${problems.join("\n- ")}`);
  return { get: (id) => actions.get(id), list: () => [...actions.values()].map(({ problems: _, ...a }) => a), rights: data.rights };
}
