/**
 * SAMPLE ONLY. Stands in for the conversation API with simple English and French phrase
 * matching; no AI is called. The screens ask two things of it: which report a sentence is
 * about, and what the sentence changes. Replace this file when the API contract arrives.
 */
import { RA } from "../../configs/reportAssistant/keys";

/** Lower case and without accents, so "Ménages" and "menages" read the same. */
const plain = (text) =>
  text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();

const REPORT_WORDS = {
  stock_transactions: /\b(stock|issued?|received|returned)\b/,
  households: /\b(households?|famil(y|ies)|menages?)\b/,
  user_sync: /\b(sync(ed)?|users?|devices?|synchro\w*|utilisateurs?)\b/,
  child_list: /\b(child(ren)?|referred|treated|enfants?)\b/,
};

const PHRASES = {
  period: [
    [/\b(today|aujourd'?hui)\b/, RA.OPT_TODAY],
    [/\b((last|this|past) (week|7 days)|semaine derniere|7 derniers jours)\b/, RA.OPT_WEEK],
    [/\b(all dates|whole period|toutes les dates)\b/, RA.OPT_CAMPAIGN],
  ],
  area: [
    [/\bprovince a\b/, RA.OPT_PROVINCE_A],
    [/\bprovince b\b/, RA.OPT_PROVINCE_B],
    [/\bprovince c\b/, RA.OPT_PROVINCE_C],
    [/\b(all provinces|everywhere|all areas|toutes les provinces)\b/, RA.OPT_CAMPAIGN],
  ],
  status: [
    [/\b(not treated|non traites?)\b/, RA.OPT_NOT_TREATED],
    [/\b(treated|traites?)\b/, RA.OPT_TREATED],
    [/\b(referred|referes?)\b/, RA.OPT_REFERRED],
  ],
  movement: [
    [/\b(received|recus?)\b/, RA.OPT_RECEIVED],
    [/\b(issued|distribues?)\b/, RA.OPT_ISSUED],
    [/\b(returned|retournes?)\b/, RA.OPT_RETURNED],
  ],
  lag: [
    [/\b(1 day|1 jour)\b/, RA.OPT_DAY1],
    [/\b(3 days|3 jours)\b/, RA.OPT_DAY3],
    [/\b7 (days|jours)\b/, RA.OPT_DAY7],
  ],
};

const HIDE = "remove|hide|drop|without|retirer|enlever|masquer|sans";
const SHOW = "add|show|include|ajouter|afficher|inclure";

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The template named in the sentence, or else the report the words point to. */
export const findChoice = (sentence, choices) => {
  const text = plain(sentence);
  const named = choices.find((choice) => text.includes(plain(choice.name)));
  if (named) return named;
  const id = Object.keys(REPORT_WORDS).find((key) => REPORT_WORDS[key].test(text));
  return choices.find((choice) => choice.report.id === id) || null;
};

/** What a sentence asks for: answers to set, and columns to show or hide. */
export const interpret = (sentence, report, t) => {
  const text = plain(sentence);
  const answers = {};
  report.prompts.forEach((prompt) => {
    // A choice typed exactly, else a known phrase.
    const exact = prompt.options.find((option) => plain(t(option)) === text || (prompt.id === "area" && text.includes(plain(t(option)))));
    const phrase = (PHRASES[prompt.id] || []).find(([pattern]) => pattern.test(text));
    const value = exact || (phrase && prompt.options.includes(phrase[1]) && phrase[1]);
    if (value) answers[prompt.id] = value;
  });

  const named = (verbs) =>
    report.columns
      .filter((column) => new RegExp(`\\b(${verbs})\\b( the| la colonne| le| la)? ${escape(plain(t(column.label)).split(" ")[0])}\\b`).test(text))
      .map((column) => column.key);

  return { answers, hide: named(HIDE), show: named(SHOW) };
};
