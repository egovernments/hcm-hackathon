/**
 * PROTOTYPE ONLY. Stands in for the conversation API with simple phrase matching; no AI is called.
 * The screens ask two things of it: which report a sentence is about, and what it changes.
 * Replace this file when the real API contract arrives.
 */
const REPORT_WORDS = {
  stock_transactions: /\b(stock|issued?|received|returned)\b/,
  households: /\b(households?|famil(y|ies))\b/,
  user_sync: /\b(sync(ed)?|users?|devices?)\b/,
  child_list: /\b(child(ren)?|referred|treated)\b/,
};

/** Names for the answers, as shown on the tags. */
export const ANSWER_LABELS = { period: "Dates", area: "Area", status: "Children", movement: "Movement", lag: "Not synced for" };

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const says = (text, phrase) => new RegExp(`\\b${escape(phrase.toLowerCase())}\\b`).test(text);

/** The saved template named in the sentence, or else the report the words point to. */
export const findChoice = (sentence, choices) => {
  const text = sentence.toLowerCase();
  const named = choices.find((choice) => text.includes(choice.name.toLowerCase()));
  if (named) return named;
  const id = Object.keys(REPORT_WORDS).find((key) => REPORT_WORDS[key].test(text));
  return choices.find((choice) => choice.report.id === id) || null;
};

const readPeriod = (text) => {
  if (/\btoday\b/.test(text)) return "Today";
  if (/\b(last|this|past) (week|7 days|seven days)\b/.test(text)) return "Last 7 days";
  if (/\b(all dates|whole period|entire period)\b/.test(text)) return "Whole campaign";
  return null;
};

const readArea = (text) => {
  const province = text.match(/\bprovince ([abc])\b/);
  if (province) return `Province ${province[1].toUpperCase()}`;
  return /\b(all provinces|everywhere|whole campaign|all areas)\b/.test(text) ? "Whole campaign" : null;
};

/** What a sentence asks for: answers to set, and columns to show or hide. */
export const interpret = (sentence, report) => {
  const text = sentence.toLowerCase().trim();
  const answers = {};
  report.prompts.forEach((prompt) => {
    let value = null;
    if (prompt.id === "period") value = readPeriod(text);
    else if (prompt.id === "area") value = readArea(text);
    // Longest first, so "not treated" is not read as "treated".
    else value = [...prompt.options].sort((a, b) => b.length - a.length).find((option) => says(text, option));
    // "All" and "Everyone" are only taken when they are the whole answer.
    if (["All", "Everyone"].includes(value) && text !== value.toLowerCase()) value = null;
    const exact = prompt.options.find((option) => option.toLowerCase() === text);
    if (exact) value = value || exact;
    if (value) answers[prompt.id] = value;
  });

  const named = (verbs) =>
    report.columns
      .filter((column) => new RegExp(`\\b(${verbs})\\b( the)? ${escape(column.label.toLowerCase().split(" ")[0])}\\b`).test(text))
      .map((column) => column.key);

  return { answers, hide: named("remove|hide|drop|without"), show: named("add|show|include") };
};
