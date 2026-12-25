// The reading page of a saved report, from the same template as its PDF: the file service says which parts it has and what each one shows (blocks.mjs draws
// them). Around it stands what only a page can do: send, change, download, look closer, go to a place. Partners read the PDF's figures and no others; for our own
// people the headline, the map and the places stand around them, drawn by the same functions as on the old page.
import { drawBlocks } from "./blocks.mjs";
import { acts, beneath, esc, hero, madeFrom, placeHref, sentLine, started, turned } from "./html.mjs";

const line = (t, cls = "") => t ? `<p${cls && ` class="${cls}"`}>${esc(t)}</p>` : "";
const facts = (l) => l.length ? `<dl class="rb-facts">${l.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>` : "";
/** Partners have no panel for closer looks, and a figure their file doesn't have must not stand here: they get the names. */
const names = (F, p, base) => { const l = F.kids(p); return l.length < 2 ? "" : `<section id="places"><h2>Open one place</h2><ul class="rb-places">${l.map((k) => `<li><a href="${esc(placeHref(base, k))}">${esc(k.name)}</a></li>`).join("")}</ul></section>`; };
/** What a partner was sent earlier is said without the figure from then, which their file doesn't have either. */
const since = (sent, partner) => !partner || sent?.kind !== "changed" ? sentLine(sent) : `<p class="rd-sent">The data changed after this was ${sent.word === "shared" ? "shared with" : "sent to"} you.</p>`;

/** `paper`: what the file service laid out. `maps`: the drawn map of a part, by its id. F and p are missing when the report has no result of its own to go down from. */
export function paperPage({ paper, report, F, p, base, here, order, notes = [], sent, was, maps = new Map(), source, cover }) {
  // Our own people get the headline, the map of the areas and what stands under the parts as every other reading page draws them. Partners don't: those can hold
  // figures their file doesn't have.
  const own = F && !F.partner && !paper.partner, said = own ? [F.answer(p), F.trend(p)].filter(Boolean).join(" ") : "", foot = facts(paper.facts) + acts(report, here), down = own ? beneath({ F, p, base, here, order, was, parts: paper.blocks, source, cover, sent }) : F?.partner ? names(F, p, base) : "";
  const top = `${turned(report)}<div class="rd-what">${line(paper.campaign)}${paper.under.map((t) => line(t, "rd-dates")).join("")}</div><h1>${esc(paper.title)}</h1>${line(said, "rd-lead")}${own ? started(F, p, cover) : ""}${line(paper.subtitle)}${line(paper.label, "rb-label")}<span data-closer></span>${madeFrom(report)}${since(sent, paper.partner)}${notes.map((t) => line(t, "rd-quiet")).join("")}`;
  return `${own ? hero(F, p, base, top, foot) : `<div class="rd-top rb-top">${top}${foot}</div>`}
<div class="rb-paper">${drawBlocks(paper, { map: (id) => maps.get(id) ?? line("This page can't draw this map. The PDF has it.", "rd-quiet") })}</div>${down}`;
}
