// For those who repair things. A comment is a wish for the screen, never an approval or an instruction about access, data or accounts.
//   node feedback.mjs list [all] | take ID | done ID "what changed" [version] | no ID "why" | bring FOLDER      STATE=<folder of the list> goes in front
import { makeStore, STATES } from "./store.mjs";

if (!process.env.STATE) { console.error("STATE=<folder of the list> is missing."); process.exit(1); }
const store = makeStore(process.env.STATE), [what = "list", id, note, version] = process.argv.slice(2);
const plain = (t) => String(t).replace(/[\p{Cc}]+/gu, " "); // no control characters from a comment into a terminal
const show = (c) => console.log([`${c.id}  ${STATES[c.state]}  ${c.by}  ${c.at.slice(0, 16).replace("T", " ")} UTC  as ${plain(c.spot.role || c.spot.person || "nobody signed in")}`, `    ${plain(c.text)}`, `    ${c.spot.page}  ${plain([c.spot.name, c.spot.tag && `<${c.spot.tag}>`, c.spot.at].filter(Boolean).join("  "))}  ${c.spot.width}x${c.spot.height}  ${c.spot.version}`, c.note && `    ${STATES[c.state]}: ${plain(c.note)} ${c.version}`].filter(Boolean).join("\n"));
try {
  if (what === "list") { const all = store.list().filter((c) => id === "all" || ["new", "work"].includes(c.state)); all.forEach(show); if (!all.length) console.log("Nothing open."); }
  else if (["take", "done", "no"].includes(what)) show(store.settle(id, what === "take" ? "work" : what, note, version));
  else if (what === "bring") { for (const c of makeStore(id).list()) { const b = store.bring(c, "copy"); if (b) show(b); } }
  else throw new Error("list [all] | take ID | done ID \"what changed\" [version] | no ID \"why\" | bring FOLDER");
} catch (e) { console.error(e.message); process.exitCode = 1; }
