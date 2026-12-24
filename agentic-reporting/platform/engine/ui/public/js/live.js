// What is true now, whether something needs this person, and what is happening. Nothing in the list moves by itself: news waits behind a button.
import { h, set, say, state, card, icon, alertBox, quote } from "./dom.js";
import { story, step, stateFor, aboutHealth, healthOpen, HEALTH, UNCONFIRMED, joined, areaLine, missing, who, amount, known, place, longPlace, counts, startedBy, MODES, PARTS } from "./words.js";
import { caring } from "./care.js";
import { seenButton } from "./waiting.js";
import { proposeLink } from "./propose.js";
import { day, moment, range, ago, own, count, freshness } from "./time.js";
import { post } from "./api.js";

const PAGE = 12;
const FIGURES = [["records", "Visits recorded"], ["workers_sent", "Workers who sent records"], ["phones_fetched", "Phones that fetched data"], ["sign_ins", "Sign-ins"], ["last_data", "Last data received"]];
const SPEEDS = [[0, "Paused"], [1, "As it was"], [60, "1 hour per minute"], [600, "10 hours per minute"]];

/** The one open request that waits for this person, if the stories here show exactly one. */
export function openFor(stories, person) {
  const open = new Map();
  for (const events of stories.values()) for (const e of events) {
    const id = e.data?.action_id; if (!id || !e.type) continue;
    if (e.type === "action.asked" || e.type === "action.escalated") startedBy(e.data.waits_for, events) ? open.delete(id) : open.set(id, e.data); else if (/^action\.(approved|rejected|expired|refused|done)$/.test(e.type)) open.delete(id);
  }
  const mine = [...open.values()].filter((d) => d.waits_for?.role === person?.role && (d.waits_for.place ?? null) === (person.place ?? null));
  return mine.length === 1 ? mine[0] : null;
}
/** The latest message to this person that collects what a limit held back, for a day. It says "Open Campaign live to see all of them", so it must be found here at once. */
// The total up to now in the replay, not of the whole campaign: the reports show that one, and it is larger.
export const totalWords = (v) => known(v) ? `${amount(v)} since the campaign began` : "Total not known";
export function heldFor(stories, person, now) {
  const mine = [...stories.values()].flat().filter((e) => e.type === "action.done" && e.data?.collected && e.data.to?.role === person?.role && (e.data.to.place ?? null) === (person.place ?? null) && !(Date.parse(now) - Date.parse(e.at) > 86400000));
  return mine.sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).at(-1) ?? null;
}
/** Not yet with a person: what may be about a child's health stays on top until somebody has seen or answered it. */
const pressing = (s) => (!s.healthOpen ? 0 : { yes: 3, maybe: 2, unchecked: 1 }[s.health] ?? 0);

/** How many reports about somebody's health nobody has answered: { sure, maybe }. While there is one, no page says that nothing needs anybody. */
export const unansweredHealth = (stories) => { const all = stories.filter(([, events]) => healthOpen(events)).map(([, events]) => aboutHealth(events)), sure = all.filter((x) => x === "yes").length; return { sure, maybe: all.length - sure }; };
/** `list`: what stands there to be read, or null as long as it isn't known. That the engine did nothing is only said of reports it did nothing about. */
const unread = (n, list) => {
  const one = n === 1, unclear = (list ?? []).filter((x) => x.why === "unclear").length;
  if (list?.length && list.every(isAnswer)) return `${one ? "It stands" : "They stand"} above in ${one ? "its" : "their"} own words. Please read ${one ? "it" : "them"} and decide yourself whether something is needed.`;
  if (unclear >= n) return `It isn't clear whether ${one ? "this is" : "they are"} about a child's health. Please read ${one ? "it" : "them"}.`;
  return !list || unclear || list.some((x) => isAnswer(x) || x.answered) ? `Please read ${one ? "it" : "them"} and decide yourself whether something is needed.` : `The engine did nothing about ${one ? "it" : "them"}.`;
};
const isAnswer = (x) => x.event?.type === "reply.received";
/** The first sentence of the page: { title, text, button, urgent }. */
export function needs(status, open, health = { sure: 0, maybe: 0 }, list = null) {
  const n = status.waiting_for_me, reports = status.unseen_reports || 0;
  const old = reports ? `${reports === 1 ? "1 report is" : `${reports} reports are`} also there for you to read.` : "";
  if (status.log?.ok === false) return { title: "The engine can't act at the moment", text: "Its record is damaged or can't be written. Nobody acts on what arrives now.", button: "See what is waiting", urgent: false };
  if (n == null) return { title: "Not known whether something needs you", text: "The engine doesn't say at the moment how many requests are waiting.", button: "See what is waiting", urgent: false };
  if (n > 0) return { title: n === 1 ? "1 request needs your answer" : `${n} requests need your answer`, urgent: true, button: n === 1 ? "Answer it" : "Answer them",
    text: [n === 1 && open ? `Until you answer, ${missing(open.action, open.to)}.` : n === 1 ? "Until you answer, it isn't done." : "Until you answer, they aren't done.", old].filter(Boolean).join(" ") };
  const what = list?.length && list.every(isAnswer) ? "answer" : "report";
  if (reports) return { title: reports === 1 ? `1 ${what} is there for you to read` : `${reports} ${what}s are there for you to read`, text: unread(reports, list), button: reports === 1 ? "Read it" : "Read them", urgent: true };
  const left = health.sure + health.maybe, about = health.maybe ? "may be about a child's health" : left === 1 ? "is about a child's health" : "are about a child's health";
  if (left) return { title: left === 1 ? "1 health report is unanswered" : `${left} health reports are unanswered`, text: `${left === 1 ? "It" : "They"} ${about}. No request needs your answer.`, button: null, urgent: false };
  if (status.unseen_reports == null) return { title: "No request needs your answer", text: "Whether there are reports for you to read isn't known at the moment.", button: null, urgent: false };
  return { title: "Nothing needs you now", text: "When an agent needs your yes or no, it says so here.", button: null, urgent: false };
}
export function health(parts) {
  const by = new Map((parts ?? []).map((p) => [p.part, p])), late = [], dark = [], unused = [];
  for (const [id, label] of Object.entries(PARTS)) {
    const p = by.get(id);
    if (p?.state === "late") late.push(p.last_at ? `${label}, nothing heard for ${ago(p.last_at)} (since ${own(p.last_at)}, your time)${p.reason ? `. ${p.reason}` : ""}` : `${label}, since when isn't known`);
    else if (p?.state === "not_known" && p.unused === true) unused.push(p.reason || `${label}: not used yet.`); // nothing to do so far is no fault
    else if (p?.state !== "ok") dark.push(label);
  }
  const words = [late.length && `Late: ${late.join("; ")}.`, dark.length && `Not known whether it works: ${dark.join(", ")}.`].filter(Boolean).join(" ");
  return { fine: !words, words: [words || (unused.length ? "All parts in use report on time." : "All its parts report on time."), ...unused].join(" ") };
}
export const modeWords = (value) => (MODES[value] ? MODES[value][1].replace(/^It/, value === "stopped" ? "The engine is stopped. It" : "The engine") : "Not known how far the engine may go. It counts as stopped.");

export function live(root, { feed, me }) {
  // 1. Does something need me?
  const head = h("h1", { class: "dg-title", tabindex: "-1" }), sub = h("p", { class: "dg-lead" }), go = h("a", { class: "dg-btn dg-btn-primary", href: "#/waiting" });
  const pulse = h("span", { class: "pulse-icon" }), engine = h("p", { class: "pulse" }), pulseBox = h("div", { class: "pulse-row" }, pulse, engine);
  const heldLink = h("a", { class: "dg-link" }, "See all of them"), heldWhen = h("span"), heldBox = h("div", { class: "pulse-row held-note", hidden: true }, h("span", { class: "pulse-icon", "data-kind": "warning" }, icon("warning")), h("p", { class: "pulse" }, heldWhen, " ", heldLink));
  // 2. Today so far
  const span = h("p", { class: "meta" }), cells = new Map(FIGURES.map(([k, label]) => [k, { value: h("dd", { class: "fig" }), tag: h("dd", { class: "fig-tag" }), label }]));
  const explain = () => { told = !told; for (const b of root.querySelectorAll(".why-sim")) b.setAttribute("aria-expanded", String(told)); notes(); };
  const simulated = () => h("button", { class: "why-sim", type: "button", "aria-expanded": String(told), "aria-controls": "today-note", onclick: explain }, h("span", { class: "tag", "data-tag": "simulated" }, "Simulated"), h("span", { class: "visually-hidden" }, " Why?"));
  const note = h("p", { class: "dg-hint", id: "today-note" });
  const total = h("small", { class: "meta" }), areas = h("dl", { class: "facts areas" }), areaSays = h("span"), byArea = h("details", { class: "by-area" }, h("summary", null, areaSays, icon("down")), areas);
  cells.get("records").tag.append(total);
  let told = false, areaWords = "";
  // 3. What is happening
  const news = h("button", { class: "dg-btn news", type: "button", onclick: () => { draw(); title.focus(); } }), title = h("h2", { class: "dg-h2", tabindex: "-1" }, "What is happening");
  const urgentTitle = h("h2", { class: "dg-h2", tabindex: "-1" }), urgentList = h("ol", { class: "rows" }), urgentMore = h("button", { class: "dg-btn", type: "button", onclick: () => { allUrgent = true; rows(); } });
  // What may be about a child's health comes next, before everything else, as long as nobody has answered it.
  const unclearTitle = h("h2", { class: "dg-h2", tabindex: "-1" }), unclearList = h("ol", { class: "rows" }), unclearMore = h("button", { class: "dg-btn", type: "button", onclick: () => { allUnclear = true; rows(); } }), unclear = card(unclearTitle, unclearList, unclearMore); unclear.classList.add("unclear"); unclear.hidden = true;
  const urgent = card(urgentTitle, urgentList, urgentMore); urgent.classList.add("urgent"); urgent.hidden = true;
  // A new report about a child's health is said at once, but over the page and not in it, so that nothing moves.
  const showIt = h("button", { class: "dg-btn", type: "button", onclick: () => { draw(); scrollTo(0, 0); (toast.dataset.kind === "maybe" ? unclearTitle : urgentTitle).focus(); } }, "Show it"), toastWords = h("b"), toast = h("div", { class: "toast", role: "alert", hidden: true }, icon("warning"), toastWords, showIt);
  const list = h("ol", { class: "rows" }), more = h("button", { class: "dg-btn", type: "button", onclick: () => { limit += PAGE; rows(); } }), none = h("p", { class: "dg-empty" });
  const heard = h("p", { class: "visually-hidden", role: "status" });
  let shown = new Map(), order = [], fresh = new Set(), limit = PAGE, drawn = false, allUrgent = false, allUnclear = false;

  const control = me.may.mode || me.may.clock ? controls(feed, me) : null;
  // An answer to this person stands at the top, in its own words, until they mark it as seen. Only what is certainly about a child's health comes before it: many answers must not push that off the screen. Only a new list draws it again.
  const answersTitle = h("h2", { class: "dg-h2", tabindex: "-1" }), answersList = h("ol", { class: "rows" }), answers = card(answersTitle, answersList); answers.classList.add("answers"); answers.hidden = true;
  let answered = "";
  function answersDrawn() {
    const all = feed.answers(), sign = all.map((x) => x.event.id).join(); if (sign === answered) return false;
    answered = sign; answers.hidden = !all.length; say(answersTitle, all.length === 1 ? "An answer for you to read" : `${all.length} answers for you to read`);
    set(answersList, all.map(({ event }) => { const s = step(event); return h("li", { class: "row" }, h("span", { class: "row-main" }, h("b", { class: "whole" }, s.text), s.quote && quote(s.quote, event.data), h("span", { class: "meta" }, moment(event.at)), h("span", null, h("a", { class: "dg-link", href: "#/story/" + encodeURIComponent(event.chain) }, "See the whole story"))), h("span", { class: "row-side" }, seenButton(event, s.text, () => { answersTitle.focus(); feed.read(true); }))); }));
    return true;
  }
  set(root, urgent, answers, unclear,
    card(h("div", { class: "ask-row" }, h("div", null, head, sub), h("div", { class: "ask-side" }, go, proposeLink())), pulseBox, heldBox),
    card(h("div", { class: "head-row" }, h("h2", { class: "dg-h2" }, "Today so far"), span),
      h("div", { class: "figs" }, [...cells].map(([, c]) => h("dl", null, h("dt", null, c.label), c.value, c.tag))), note, byArea),
    card(h("div", { class: "head-row fixed" }, title, news), heard, none, list, more),
    control?.el, toast);

  const listed = () => { const twice = joined(feed.book.stories); return [...feed.book.stories].filter(([chain, events]) => (!twice.has(chain) || healthOpen(events)) && events.some((e) => !counts(e))); };
  const changed = () => listed().filter(([chain, events]) => events.length !== shown.get(chain)?.size);
  function draw() {
    const before = shown;
    shown = new Map(listed().map(([chain, events]) => [chain, story(chain, events)]));
    order = [...shown.values()].sort((a, b) => pressing(b) - pressing(a) || (pressing(a) ? (Date.parse(a.from) || 0) - (Date.parse(b.from) || 0) : (Date.parse(b.to) || 0) - (Date.parse(a.to) || 0)));
    fresh = drawn ? new Set(order.filter((s) => before.get(s.chain)?.size !== s.size).map((s) => s.chain)) : new Set();
    drawn = Boolean(feed.loaded);
    rows(); waiting(); if (feed.status) status();
  }
  function rows() {
    const first = order.filter((s) => pressing(s) === 3), unsure = order.filter((s) => [1, 2].includes(pressing(s))), others = order.filter((s) => !pressing(s));
    urgent.hidden = !first.length; say(urgentTitle, first.length === 1 ? "A report about a child's health" : `${first.length} reports about children's health`);
    set(urgentList, (allUrgent ? first : first.slice(0, 3)).map((s) => row(s, false))); urgentMore.hidden = allUrgent || first.length <= 3; say(urgentMore, `Show all ${first.length}`);
    unclear.hidden = !unsure.length; say(unclearTitle, unsure.length === 1 ? "A report that may be about a child's health" : `${unsure.length} reports that may be about a child's health`);
    set(unclearList, (allUnclear ? unsure : unsure.slice(0, 3)).map((s) => row(s, true, true))); unclearMore.hidden = allUnclear || unsure.length <= 3; say(unclearMore, `Show all ${unsure.length}`);
    set(list, others.slice(0, limit).map((s) => row(s, true)));
    const rest = others.length - limit;
    more.hidden = rest <= 0; say(more, `Show ${Math.min(rest, PAGE)} more`);
    none.hidden = others.length > 0; say(none, !feed.loaded ? "Loading what has happened…" : first.length + unsure.length ? "Nothing else has been reported yet." : "Nothing has been reported in this replay yet. Reports and what follows from them appear here.");
  }
  function row(s, marked, care = !marked) {
    return h("li", null, h("a", { class: "row", href: "#/story/" + encodeURIComponent(s.chain) },
      h("span", { class: "row-main" }, marked && s.health && h("span", { class: s.health === "yes" ? "health-mark" : "health-mark maybe" }, icon("warning"), HEALTH[s.health]), h("b", null, s.title), ((s.latest && s.latest !== s.state.word) || s.again > 0 || s.unconfirmed) && h("span", { class: "row-sub" }, [s.unconfirmed && UNCONFIRMED, s.latest !== s.state.word && s.latest, s.again > 0 && !s.latest.startsWith("Reported again") && `Reported again, ${s.again === 1 ? "once" : `${s.again} times`}`].filter(Boolean).join(" · "))),
      h("span", { class: "row-side" }, state(stateFor(s, feed.answers(s.chain).length > 0)), !marked && !s.duty && s.told && h("span", { class: "meta" }, `To ${who(s.told)}`), s.duty && h("span", { class: "meta" }, `With ${who(s.duty)}`), h("span", { class: "meta" }, fresh.has(s.chain) && h("b", { class: "new" }, "New "), range(s.from, s.to)))), care && caring(s, me, () => { if (feed.status) status(); }));
  }
  /** Who looks after a child is shown at once; the words change in their place, nothing moves. */
  function taken(e) {
    const i = order.findIndex((s) => s.chain === e.chain), events = feed.book.stories.get(e.chain); if (i < 0 || !events) return;
    order[i] = story(e.chain, events); shown.set(e.chain, order[i]); rows();
  }
  function waiting() {
    const all = changed(), n = all.length;
    const higher = drawn ? Math.max(0, ...all.map(([chain, events]) => { const now = pressing(story(chain, events)), was = pressing(shown.get(chain) ?? {}); return now === 3 && was !== 3 ? 3 : now && !was ? 2 : 0; })) : 0, child = higher > 0;
    if (child) { toast.dataset.kind = higher === 3 ? "yes" : "maybe"; say(toastWords, higher === 3 ? "New report about a child's health" : "New report that may be about a child's health"); }
    if (child && toast.hidden) { showIt.disabled = true; setTimeout(() => { showIt.disabled = false; }, 700); } // a finger already on its way must not press it
    toast.hidden = !child;
    news.classList.toggle("off", n === 0); news.disabled = n === 0;
    say(news, n ? `${n} new` : freshness(feed)); say(heard, n ? `${n} new in the list` : "");
  }
  function status() {
    const s = feed.status;
    if (!s) { say(head, "Loading what is happening now…"); go.hidden = true; pulseBox.hidden = true; return; }
    const now = needs(s, openFor(feed.book.stories, me.person), unansweredHealth(listed()), feed.unread?.map((x) => ({ ...x, answered: Boolean(feed.book.stories.get(x.event.chain)?.some((e) => e.type === "reply.received")) }))), h2 = health(s.parts);
    say(head, now.title); say(sub, now.text); go.hidden = !now.button; pulseBox.hidden = false;
    say(go, now.button ?? ""); go.classList.toggle("dg-btn-primary", now.urgent);
    const stopped = !MODES[s.mode?.value] || s.mode.value === "stopped", kind = h2.fine && !stopped ? "success" : "warning";
    if (pulse.dataset.kind !== kind) { pulse.dataset.kind = kind; set(pulse, icon(kind)); }
    say(engine, `${modeWords(s.mode?.value)} ${h2.words}`);
    const kept = heldFor(feed.book.stories, me.person, s.clock?.at); heldBox.hidden = !kept;
    if (kept) { say(heldWhen, `Messages to you were held back, because too many came at once (${moment(kept.at)}).`); heldLink.href = "#/story/" + encodeURIComponent(kept.chain); }
    const t = s.today ?? {};
    say(span, t.from && t.to ? range(t.from, t.to) : "Which hours these figures cover isn't known");
    for (const [k, c] of cells) {
      const v = t[k];
      say(c.value, amount(v)); c.value.classList.toggle("unknown", !known(v)); c.value.classList.toggle("words", k === "last_data");
      // Marked is what HCM can't tell anybody (it carries a note). That all data here is made up stands once, at the top.
      const marked = Boolean(v?.stand_in && v.note);
      if (k !== "records" && Boolean(c.tag.firstChild) !== marked) set(c.tag, marked && simulated());
    }
    notes();
    say(total, totalWords(s.records_total));
    // The areas that have been silent longest come first; one nobody has heard from is not known, not left out.
    const list = [...(s.last_data_by_place ?? [])].sort((a, b) => (Date.parse(a.value) || 0) - (Date.parse(b.value) || 0)), words = JSON.stringify(list.map((x) => [x.place, x.value, x.stand_in]));
    byArea.hidden = !list.length || t.work_day === false; // on a day without work, silence says nothing
    say(areaSays, areaLine(list, s.clock?.at));
    if (words !== areaWords) { areaWords = words; set(areas, list.map((x) => h("div", null, h("dt", null, longPlace(x.place)), h("dd", { class: known(x) ? null : "unknown" }, amount(x))))); }
    control?.update(s);
  }
  /** Why something isn't known is always said; why it is simulated, on pressing the word. */
  function notes() {
    const t = feed.status?.today ?? {};
    const x = feed.status?.example;
    say(note, [x && `Example added for the demo: ${x.title}. The records of ${place(x.place)} from ${range(x.from, x.to)} are left out, so these figures are lower.`, t.work_day === false && `No campaign work is planned today.${t.next_work_day ? ` The next work day is ${day(t.next_work_day)}.` : ""}`, told && "Simulated: HCM doesn't report this today, so the replay makes it up.",
      ...FIGURES.filter(([k]) => !known(t[k]) && t[k]?.reason).map(([k, label]) => `${label}: not known. ${t[k].reason}`)].filter(Boolean).join(" "));
    note.hidden = !note.textContent;
  }
  answersDrawn(); draw(); status();
  return {
    unread: () => { if (answersDrawn()) rows(); if (feed.status) status(); },
    stories: (e) => { if (e.detail?.fresh || !drawn) draw(); else { if (e.detail?.event?.type === "report.taken") taken(e.detail.event); waiting(); } if (feed.status) status(); },
    status, link: waiting,
  };
}

/** Only for national and state: how far the engine may go, and how fast the replay runs. */
function controls(feed, me) {
  const said = h("div", { class: "said", role: "status" }), halt = h("button", { class: "dg-btn", type: "button", onclick: () => mode("stopped") }, "Stop all actions");
  const radio = (name, value, label, hint, act) => h("label", { class: "pick" }, h("input", { type: "radio", name, value, onchange: act }), h("span", null, h("b", null, label), hint && h("small", null, hint)));
  const modes = h("fieldset", { class: "picks" }, h("legend", null, "How far the engine may go"), Object.entries(MODES).map(([k, [label, hint]]) => radio("mode", k, label, hint, () => mode(k))));
  const speeds = h("fieldset", { class: "picks" }, h("legend", null, "Speed of the replay"), SPEEDS.map(([v, label]) => radio("speed", v, label, null, () => speed(v))));
  let busy = false;
  const run = async (work, done) => {
    if (busy) return; busy = true; halt.disabled = modes.disabled = speeds.disabled = true;
    try { const r = await work(); set(said, h("p", null, done(r))); }
    catch (e) { set(said, alertBox("error", "Not changed", h("p", null, e.message))); }
    finally { busy = false; modes.disabled = speeds.disabled = false; halt.disabled = false; if (feed.status) update(feed.status); }
  };
  const mode = (value) => run(() => post("/api/mode", { mode: value }), (r) => {
    if (feed.status) feed.status.mode = { value: r.mode, since: r.since };
    const n = r.in_flight?.length ?? 0;
    return `Changed. The engine: ${(MODES[r.mode]?.[0] ?? "not known").toLowerCase()}.${n ? ` ${count(n, "action")} had already gone out and can't be stopped.` : ""}`;
  });
  const speed = (value) => run(() => post("/api/clock", { speed: value }), (r) => { if (feed.status) feed.status.clock = r.clock; return "The speed was changed."; });
  function update(s) {
    if (busy) return;
    for (const i of modes.querySelectorAll("input")) i.checked = i.value === s.mode?.value;
    for (const i of speeds.querySelectorAll("input")) i.checked = Number(i.value) === s.clock?.speed;
    halt.disabled = s.mode?.value === "stopped";
  }
  return { update, el: card(h("div", { class: "head-row" }, h("h2", { class: "dg-h2" }, "Control the engine"), me.may.mode && halt), said, h("div", { class: "two" }, me.may.mode && modes, me.may.clock && speeds)) };
}
