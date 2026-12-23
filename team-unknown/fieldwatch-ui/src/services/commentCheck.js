// Checks the comments on a flag step before it is saved. Each comment gets
// its own answer; nothing is scored and the person can always save anyway.
//
// 1. Used before: the same text (ignoring case, spacing and punctuation) that
//    this user wrote on another flag. Only a hash of each saved comment is
//    kept, in this tab's sessionStorage, so no comment text is stored.
// 2. Doesn't fit / too vague: Claude reads the comment, through the dev
//    server's AI helper (server/ai). A built site has no helper, so only the
//    first check runs there.

import { askAi } from "./ai.js";
import { ACTION_TYPES, CONTACT, REASONS, RULE_INFO } from "../utils/constants.js";

const KEEP = 50;

export const VERDICT_LABELS = {
  reused: "Used before",
  doesnt_fit: "Doesn't fit this flag",
  too_vague: "Too vague",
};

/** Lower case, no accents, punctuation or extra spaces. */
export const normalise = (s) =>
  String(s ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** cyrb53: a fast 53-bit string hash. Not for secrets; only to spot repeats. */
function hash(str, seed = 0) {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

const storeKey = (user) => `fw-comment-hashes:${user}`;

function load(user) {
  try {
    const list = JSON.parse(sessionStorage.getItem(storeKey(user)) || "[]");
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/** The other flag this user wrote the same comment on, or null. */
export function usedOn(user, flagId, text) {
  const n = normalise(text);
  if (!user || !n) return null;
  const h = hash(n);
  const hit = load(user).findLast((e) => e.h === h && e.flag !== flagId);
  return hit ? hit.flag : null;
}

/** Keeps a hash of each saved comment, for usedOn. */
export function remember(user, flagId, texts) {
  if (!user) return;
  const list = load(user);
  for (const t of texts) {
    const n = normalise(t);
    if (n) list.push({ flag: flagId, h: hash(n) });
  }
  try {
    sessionStorage.setItem(storeKey(user), JSON.stringify(list.slice(-KEEP)));
  } catch {
    /* storage full or blocked: the repeat check just sees less */
  }
}

/** What Claude is told about the flag, or about a group (groupFacts in GroupDialog): the rule and the numbers, not the worker or the place. */
function flagFacts(flag) {
  const info = RULE_INFO[flag.ruleId] || {};
  return {
    title: flag.title,
    rule_id: flag.ruleId,
    severity: flag.severity,
    status: flag.status,
    measured: flag.measured,
    threshold: flag.threshold,
    unit: flag.unit || info.unit,
    explanation: flag.explanation,
    innocent_reason: flag.innocentReason,
  };
}

/**
 * Checks the typed comments of one step.
 * @param comments [{ field, text }], only the non-empty ones
 * @param values   every value in the form, for the chosen reason or action
 * @returns { warnings: { [field]: { verdict, reason } }, aiError, aiChecked }
 */
export async function checkComments({ user, flag, action, comments, values, ai }) {
  const warnings = {};
  for (const c of comments) {
    const other = usedOn(user, flag.id, c.text);
    if (other != null) {
      warnings[c.field] = { verdict: "reused", reason: `You wrote the same text on ${typeof other === "number" ? `flag #${other}` : other}. Write what you found this time.` };
    }
  }
  const ask = comments.filter((c) => !warnings[c.field]);
  if (!ai || !ask.length) return { warnings, aiError: null, aiChecked: false };
  const choices = {
    reason: values.reasonText || REASONS[values.reasonCode],
    action_type: ACTION_TYPES[values.action_type],
    contact_made: CONTACT[values.contact_made],
    action_due: values.action_due || undefined,
  };
  // The AI helper calls the step's note "note"; the dialog sends it as workflow.comments.
  const toAi = (field) => (field === "comments" ? "note" : field);
  const fromAi = (field) => (field === "note" ? "comments" : field);
  try {
    const answer = await askAi("comment", { action, flag: flagFacts(flag), choices, comments: ask.map((c) => ({ ...c, field: toAi(c.field) })) });
    for (const a of answer.comments || []) {
      if (a.verdict && a.verdict !== "fits" && VERDICT_LABELS[a.verdict]) warnings[fromAi(a.field)] = { verdict: a.verdict, reason: a.reason };
    }
    return { warnings, aiError: null, aiChecked: true };
  } catch (e) {
    return { warnings, aiError: e.message, aiChecked: false };
  }
}
