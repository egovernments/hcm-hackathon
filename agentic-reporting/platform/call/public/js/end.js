// After the call: what was passed on, what wasn't, and only what the engine really confirmed.
import { alertBox, h } from "/engine-ui/js/dom.js";
import { depotEnd } from "./depot.js";
import { conversation } from "./subtitles.js";

const WHY = { caller: "You hung up.", lost: "The line dropped.", time: "The call reached its time limit.", no_line: "The line never connected.", done: "The desk hung up, because nothing more was said.", silent: "The desk hung up, because it heard nothing.", service: "The call service was restarted.", fault: "A fault at the desk cut the call off." };
const NOW = {
  normal: "The campaign system is looking at it now.", ask_first: "The campaign system is looking at it now.",
  log_only: "The campaign system is in test mode. It writes down what it would do, but sends nothing to anyone.",
  stopped: "The campaign system is stopped. Nobody acts on this until it is started again.",
};
export function endScreen(v, { show, face, demo, place, engine, again }) {
  const parts = v.sent.flatMap((s) => s.parts), lost = parts.filter((p) => p.state === "not_passed"), waits = parts.some((p) => p.state === "waiting"), warning = parts.find((p) => p.warning)?.warning;
  const link = engine.url && !(location.protocol === "https:" && !engine.url.startsWith("https:")) ? engine.url.replace(/\/$/, "") : null;
  const chains = [...new Set(parts.map((p) => p.chain).filter(Boolean))];
  const asked = depotEnd(v.warehouse), box = !parts.length && asked ? null : !parts.length && v.thinking !== undefined && v.said.some((s) => s.who === "caller") ? alertBox("info", "No report in this call", h("p", null, "Nothing was passed on, because you reported nothing. If something has happened, call again or type it."))
    : !parts.length ? alertBox("warning", "Nothing was passed on", h("p", null, "The desk heard no report in this call. If something has happened, call again or type it."))
    : waits ? alertBox("info", "Passing it on…")
    : lost.length ? alertBox("error", lost.length === parts.length ? "This was NOT passed on" : "Only a part was passed on", h("p", null, lost[0].later ? "The campaign system can't take it right now." : lost[0].reason),
      !lost[0].drop &&
      h("p", null, lost[0].later ? "We keep your words and go on trying. Don't wait for that: tell your supervisor yourself." : "Your words are kept here. Go back and press “Pass on now”, or tell your supervisor yourself."))
    : alertBox(warning || v.mode === "stopped" ? "warning" : "success", "Passed on", h("p", null, warning ?? NOW[v.mode] ?? "The campaign system has it. We can't see right now whether it is working on it."));
  show("ended", face(), h("h1", { tabindex: "-1" }, "Call ended"), h("p", { class: "lead" }, `${WHY[v.ended] ?? ""} ${place}`.trim()), asked, box,
    v.sent.map((s) => h("section", { class: "report" }, h("h2", null, s.confirmed ? "You confirmed:" : "Not confirmed by you:"), h("blockquote", { class: "heard", dir: "auto" }, s.text))),
    chains.length > 0 && link && h("p", null, chains.map((c, i) => h("a", { class: "dg-link", href: `${link}/#/story/${encodeURIComponent(c)}` }, chains.length > 1 ? `See what happens with part ${i + 1} ` : "See what happens with it"))),
    chains.length > 0 && !link && h("p", { class: "small" }, "You can follow it in Campaign live."),
    h("button", { class: "dg-btn dg-btn-primary wide", type: "button", onclick: again }, "Back"), conversation(v.said), demo());
}
