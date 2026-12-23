// "Look closer" on a reading page: one step of the shared drill-down (ui/shared/drill-steps.mjs), asked as the person reading.
// The caller (read.mjs) has already found the report, its dates and this person's place in it; a place outside never gets here.
import { NotThis, drill } from "../../shared/drill-steps.mjs";

export { NotThis };
/** Reasons that may be named for any place. The others are too rare for a small place (died, referred, moved away, treatment failed) or belong to the stock list. */
const COMMON = ["absent", "refused", "house_closed", "ineligible"];
const attr = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** Tells the page's script (src/read/drill-page.js) that figures can be opened here, and from which place. Not for partners. */
export const closerMark = (F, p, base) => F.partner ? "" : `<i hidden data-drill="${attr(base)}" data-at="${attr(JSON.stringify(p.path.split("/").filter(Boolean)))}"></i>`;
/** Why a share may be low, from the campaign's own problem log: what was found, never what caused it. No AI. */
export function mayBeWhy(F, p, root = p) {
  if (F.partner) return null;
  if (F.data.unchecked) return { list: [], text: "The problem log knows only whole cycles, so it has nothing for the dates of this report." };
  const list = F.found(p).filter((x) => !["Low coverage", "Falling coverage"].includes(x.theme)).slice(0, 4).map((x) => ({ where: x.where, text: x.text, more: x.more, ask: x.step[1], step: x.step[0] }));
  // Nothing about the place itself: what was found about the area around it, as long as that area is still this person's.
  const up = !list.length && p !== root ? F.get(p.parent) : null, around = up ? { name: up.name, list: F.found(up, true).filter((x) => !["Low coverage", "Falling coverage"].includes(x.theme)).slice(0, 2).map((x) => ({ text: x.text })) } : null;
  const said = F.reasons(p, { judged: true }).list.filter((x) => COMMON.includes(x.key) && !x.small).slice(0, 3).map((x) => ({ label: x.label, count: x.count }));
  return { list, around, said, unit: F.K.none, text: list.length ? "" : "The problem log has nothing about this place." };
}
/** `asked`: the step from the address. `questions`: read.mjs's own way to ask as this person. */
export async function lookCloser({ F, p, root, report, readAt, scope, time, questions, asked }) {
  if (F.partner) throw new NotThis(403, "Not shown to partners.");
  const at = p.path.split("/").filter(Boolean), d = await drill(questions, { view: asked, at }, { campaign: report.campaign.name, type: report.campaign.type, filters: scope?.places, time }), top = root.path.split("/").filter(Boolean).length;
  const here = F.get(d.at.join("/")) ?? p, c = F.counted(p);
  const trail = [root, ...d.at.slice(top).map((_x, i) => F.get(d.at.slice(0, top + i + 1).join("/")))].filter((x, i, l) => x && l.indexOf(x) === i).map((x) => ({ name: x.name, level: x.level, at: x.path.split("/").filter(Boolean) }));
  return { ...d, name: here.name, level: here.level, trail, campaign: report.campaign.name, from: F.data.from, upTo: F.data.upTo, readAt,
    page: { target: c.target, done: c.done, same: Math.abs((c.target ?? 0) - (d.figure.target ?? 0)) < .5 && Math.abs(c.done - (d.figure.done ?? 0)) < .5 }, why: mayBeWhy(F, here, root) };
}
