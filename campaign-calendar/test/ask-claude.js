// Lets Claude read every question in questions.js, and says how many answers are right. Each question is a paid call.
//   node --env-file=.env test/ask-claude.js [part of a question]
import { readForm, replyTo } from "../lib/ask.js";
import { createQueryWriter, createReader } from "../lib/claude.js";
import { copyFor, search } from "../lib/search.js";
import { context, problem, questions, searches, tableProblem } from "./questions.js";

const read = createReader(), write = createQueryWriter(), tables = copyFor(context), wanted = [...questions, ...searches].filter(([q]) => q.toLowerCase().includes((process.argv[2] || "").toLowerCase())), wrong = [];
const one = async ([question, , want]) => {
  let raw;
  try {
    const asked = { question, today: context.today, districts: context.districts, here: null, earlier: [] };
    raw = await read(asked);
    let form = readForm({ ...raw, unused: raw.not_used }, { ...context, question }), result;
    if (form.kind === "search" || (raw.kind === "checks" && form.missing === "question")) ({ form, found: result } = await search({ ...asked, write, tables, isSignedIn: true }));
    const reply = replyTo(form, { ...context, found: result }), found = searches.some(([q]) => q === question) ? tableProblem(reply, want) : problem(reply, want);
    if (found) wrong.push(`${question}\n  ${found}\n  ${JSON.stringify(form.sql ? form : raw)}`);
  } catch (e) { wrong.push(`${question}\n  ${e.message}`); }
};
const queue = [...wanted];
await Promise.all(Array.from({ length: 8 }, async () => { while (queue.length) await one(queue.shift()); }));
console.log(`${wanted.length - wrong.length} of ${wanted.length} right`);
wrong.forEach((w) => console.log(`\n${w}`));
process.exitCode = wrong.length ? 1 : 0;
