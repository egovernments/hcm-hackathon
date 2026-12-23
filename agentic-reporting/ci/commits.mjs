// Checks new commits: the message against ci/COMMITS.md, and that a fix brings a test, by ci/QUALITY.md.
// node ci/commits.mjs [FROM]    every commit after FROM that changes our folder; without FROM those that aren't on GitHub yet
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

/** The last commit from before this form. Older ones are public and stay as they are. */
const START = "6f5c18dda5915d5b0c4fe0f2150c62ede09f64a6";
const LONGEST = 72, TYPES = ["feat", "fix", "docs", "test", "refactor", "perf", "ci", "chore"];
const VAGUE = /\b(various|misc(ellaneous)?|several (fixes|changes)|small (fixes|changes)|some (fixes|changes)|wip|stuff)\b|^(fix(es)?|updates?|changes|improvements|cleanup)$/i;
const OURS = [/@users\.noreply\.github\.com$/i, /^noreply@anthropic\.com$/i, /@example\.(org|com)$/i];
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, ADDRESS = /(?<![\w.])\d{1,3}(?:\.\d{1,3}){3}(?![\w.]*\d)/g, HOME = /\/(?:home|Users)\/[a-z][\w.-]*/g;

/** What is wrong with one message: a list of plain sentences, empty if nothing is. */
export function problems(message) {
  const lines = message.trim().split("\n"), subject = lines[0] ?? "", body = lines.slice(1), out = [];
  const form = /^([a-z]+)\(([a-z][a-z0-9-]*)\): (\S.*)$/.exec(subject);
  if (!form) out.push("The subject isn't \"type(part): what is different now\".");
  else {
    if (!TYPES.includes(form[1])) out.push(`"${form[1]}" isn't one of the types ${TYPES.join(", ")}.`);
    const words = form[3].replace(/\s*\(#\d+\)$/, "");
    if (VAGUE.test(words)) out.push("The subject doesn't say what is different.");
    if (words.endsWith(".")) out.push("The subject ends with a full stop.");
  }
  if (subject.length > LONGEST) out.push(`The subject has ${subject.length} characters; ${LONGEST} is the most.`);
  if (body.length && body[0].trim()) out.push("The second line isn't empty.");
  for (const part of ["Why", "Checks"]) if (!body.some((l) => new RegExp(`^${part}: \\S+ \\S+`).test(l))) out.push(`"${part}:" is missing or empty.`);
  const number = /\(#(\d+)\)$/.exec(subject)?.[1], none = body.some((l) => /^No issue: \S+ \S+/.test(l));
  if (!number && !none) out.push("It names no issue: put (#12) at the end of the subject, or a line \"No issue: reason\".");
  if (number && !body.some((l) => new RegExp(`^(Refs|Closes)\\b.*#${number}\\b`).test(l))) out.push(`A line "Refs #${number}" or "Closes #${number}" is missing.`);
  return [...out, ...privateThings(message)];
}

/** Emails, addresses of machines and home folders. It never repeats what it found: the log of a run is public too. */
export function privateThings(text) {
  const out = [];
  if ((text.match(EMAIL) ?? []).some((e) => !OURS.some((o) => o.test(e)))) out.push("It holds an email address.");
  if ((text.match(ADDRESS) ?? []).some((a) => !/^(127\.|0\.0\.0\.0$)/.test(a))) out.push("It holds the address of a machine.");
  if (HOME.test(text)) out.push("It holds the path of somebody's home folder.");
  HOME.lastIndex = 0;
  return out;
}

const TEST = /(^|\/)tests?\/|\.test\.[a-z]+$|(^|\/)test_[^/]+\.py$/;
/** A fix brings the test that would have caught the fault, or says why there is none (ci/QUALITY.md). `files`: what the commit adds or changes. */
export function untested(message, files) {
  if (!/^fix\(/.test(message) || files.some((f) => TEST.test(f)) || /^No test: \S+ \S+/m.test(message)) return [];
  return ["A fix without a test: change or add one in the same commit, or write a line \"No test: reason\"."];
}

/** Name and email of author and committer. */
export const people = (emails) => (emails.every((e) => OURS.some((o) => o.test(e))) ? [] : ["Author or committer has an email address that isn't a noreply one."]);

const git = (...a) => execFileSync("git", a, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const known = (c) => { try { git("cat-file", "-e", `${c}^{commit}`); return true; } catch { return false; } };

/** Files a commit adds or changes; not those it deletes. */
const changedBy = (top, id) => git("-C", top, "diff-tree", "--root", "--no-commit-id", "--name-only", "--diff-filter=d", "-r", "-z", id).split("\0").filter(Boolean);

/** New commits since `from`, oldest first. Never one from before this form. */
export function commitsSince(from) {
  const top = git("rev-parse", "--show-toplevel"), not = [START, from].filter((c) => c && !/^0+$/.test(c) && known(c)).map((c) => `^${c}`);
  if (!not.length) throw new Error("The commit to start from isn't in this copy. Fetch the whole history first.");
  const log = git("-C", top, "log", "--no-merges", "--reverse", "--format=%H%x1f%ae%x1f%ce%x1f%B%x1e", "HEAD", ...not, "--", "agentic-reporting", ".github/workflows/agentic-reporting.yml");
  return log.split("\x1e").map((c) => c.trim()).filter(Boolean).map((c) => { const [id, author, committer, message] = c.split("\x1f"); return { id, emails: [author, committer], message, files: changedBy(top, id) }; });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const all = commitsSince(process.argv[2] ?? "origin/null-junction"); let bad = 0;
  for (const c of all) {
    const found = [...problems(c.message), ...untested(c.message, c.files), ...people(c.emails)]; if (found.length) bad++;
    console.log(`${found.length ? "wrong" : "ok   "} ${c.id.slice(0, 7)}${found.map((f) => `\n        ${f}`).join("")}`);
  }
  console.log(`${all.length} new commits, ${bad} wrong.${bad ? " The form stands in agentic-reporting/ci/COMMITS.md." : ""}`);
  process.exit(bad ? 1 : 0);
}
