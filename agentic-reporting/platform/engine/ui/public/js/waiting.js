// Requests for a yes or no. A request stays where it is after the answer; new ones wait behind a button.
import { h, set, say, card, quote, alertBox, state, icon } from "./dom.js";
import { facts, way } from "./facts.js";
import { get, post } from "./api.js";
import { who, Who, verb, HEALTH, UNCONFIRMED, deed, missing, amount, step, RESULTS, startedBy } from "./words.js";
import { nobodyGets } from "./sending.js";
import { left, moment, own, freshness } from "./time.js";

const PAGE = 5;
const deedOf = (r) => deed(r.action?.id ?? "", r.action?.label, r.to);
const storyLink = (r, words = "See the whole story") => h("a", { class: "dg-link", href: "#/story/" + encodeURIComponent(r.chain) }, words);

/** Why this person can't answer. The one whose message started the story never may, although the request is addressed to their role. */
export function notYou(r, person, events = []) {
  const w = r.waits_for;
  if (!w) return "Somebody else has to answer this.";
  return person && w.role === person.role && (w.place ?? null) === (person.place ?? null) ? "It began with your own message, so somebody else has to answer. If nobody does in time, the next level up is asked." : startedBy(w, events) ? `It began with a message by ${who(w)}, who can't answer it themselves. If nobody does in time, the next level up is asked.` : `Only ${who(w)} can answer.`;
}
export function outcome(r) {
  const by = r.answer?.by ? Who(r.answer.by) : null, at = r.answer?.at ? `, ${moment(r.answer.at)}` : "";
  if (r.state === "approved") return { kind: "success", word: "Yes", text: `${by ?? "Somebody"} said yes${at}` };
  if (r.state === "rejected") return { kind: "info", word: "No", text: `${by ?? "Somebody"} said no${at}. Nothing was sent.` };
  if (r.state === "expired") return { kind: "warning", word: "Too late", text: "Nobody answered in time, so nothing was done." };
  if (r.state === "refused") return { kind: "warning", word: "Not done", text: `The situation has changed since the request, so nothing was done${by ? `, although ${who(r.answer.by)} said yes` : ""}.` };
  if (r.state === "settled") return { kind: "info", word: "Settled", text: `${RESULTS[r.answer?.result] ?? "Settled"}${by ? `, ${verb(r.answer.by, "says", "as")} ${who(r.answer.by)}${verb(r.answer.by, "", " say")}` : ""}${at}.` };
  return null;
}

/** A person stands there with role and place, an agent with its name. */
export const proposedBy = (by) => (by?.person ? who(by) : by?.name ?? "not known");

/** One request. It never changes under the finger: if its contents changed, the buttons go away first. */
export function request(r, { open, refresh, stopped, source, sending }) {
  let now = r, busy = false;
  const unsure = r.kind === "unsure", time = h("span", { class: "meta" }), box = h("div", { class: "answer" });
  const title = deedOf(r), from = source(r.chain), effect = h("p", { class: "dg-hint" }), back = r.action?.reversible ? "It can be taken back." : "It can't be taken back.", hint = () => say(effect, [back, sending()].filter(Boolean).join(" ")); hint();
  const el = h("details", { class: "dg-card request", open },
    h("summary", null, h("span", { class: "sum" }, h("b", { class: "dg-h3" }, unsure ? `Did this arrive? ${title}` : `${title}?`), h("span", { class: "meta" }, `Proposed by: ${proposedBy(r.by)}`)), time, icon("down")),
    h("div", { class: "ask-grid" },
      h("div", { class: "stack why-part" }, h("h3", { class: "small-head" }, "Why"), h("p", null, r.by?.person ? "A person proposed this by hand, without the AI. An action like this needs a second person's yes." : r.reason || "The agent gave no reason."),
        r.based_on_untrusted && h("p", { class: "caution" }, icon("warning"), "This rests on what a person wrote. Nobody has checked whether it is right."),
        (r.unconfirmed === true || from?.note) && h("p", { class: "caution" }, icon("warning"), `${UNCONFIRMED}.`),
      ),
      h("div", { class: "stack effect" }, h("h3", { class: "small-head" }, unsure ? "What was sent" : "If you say yes"),
        h("p", null, r.text ? `${r.to ? Who(r.to) : "The recipient"} ${unsure ? verb(r.to, "was sent", "were sent") : verb(r.to, "gets", "get")} this ${way(r.action?.connector)}:`.replace(" :", ":") : `${r.action?.label ?? "The action"} happens.`),
        r.text && quote(r.text, r),
        r.fields?.length > 0 && h("dl", { class: "facts" }, r.fields.map((f) => h("div", null, h("dt", null, f.label), h("dd", null, h("b", null, amount(f), f.value != null && f.unit ? ` ${f.unit}` : ""))))),
        !unsure && effect, box),
      h("div", { class: "stack known-part" }, h("h3", { class: "small-head" }, "What is known"), from && h("div", { class: "stack" }, h("p", { class: "dg-hint" }, `${from.text}:`), quote(from.quote)), facts(r.facts), h("p", null, storyLink(r)))));

  const button = (label, work) => h("button", { class: "dg-btn", type: "button", onclick: work }, label);
  const lock = (on) => { for (const b of box.querySelectorAll("button")) b.disabled = on; };
  const message = h("div", { class: "said", role: "status" }), halted = h("p", { class: "caution" }, icon("warning"), "The engine is stopped, so a yes can't be accepted now.");

  async function send(body) {
    if (busy) return;                       // the second click of a double click ends here; the gate checks again
    busy = true; lock(true); set(message, h("p", null, "Sending your answer…"));
    try {
      const a = await post("/api/approvals/" + encodeURIComponent(now.id), body);
      busy = false;
      if (body.again) { set(message, h("p", null, "A new request was made. It is in the list as soon as you refresh it.")); lock(true); refresh(true); return; }
      now = a.request; draw();
    } catch (e) {
      busy = false;
      if (e.body?.request && e.body.request.state !== "waiting") { now = e.body.request; draw(e.message); return; }
      if (e.body?.request && e.body.request.contents_hash !== now.contents_hash) return changed();
      lock(false); tick();
      set(message, alertBox("error", "Your answer isn't confirmed", h("p", null, e.message), e.status === 0 && h("p", null, "Press again when the connection is back. Your answer counts only once.")));
    }
  }
  function changed() { set(box, alertBox("warning", "This request has changed", h("p", null, "Read the new version before you answer.")), h("div", null, button("Show the new version", () => refresh(true)))); }
  function draw(note) {
    const done = outcome(now);
    if (done) {
      say(time, done.word);
      set(box, alertBox(done.kind, done.text, note && h("p", null, note), now.answer?.changed?.length > 0 && facts(now.answer.changed)),
        unsure && now.answer?.result === "not_arrived" && (now.asked_again ? h("p", null, "It was asked again as a new request.") : h("div", null, button("Ask to send it again", () => send({ again: true, contents_hash: now.contents_hash })))), message);
      return set(message);
    }
    if (!now.can_answer) return set(box, h("p", { class: "caution" }, icon("info"), notYou(now)));
    set(message);
    set(box, unsure
      ? h("div", { class: "choices" }, Object.entries(RESULTS).map(([k, label]) => button(k === "unknown" ? "I don't know" : label, () => send({ result: k }))))
      : h("div", { class: "choices" }, button(now.text ? "Yes, send it" : "Yes, do it", () => send({ yes: true, contents_hash: now.contents_hash })), button(now.text ? "No, don't send it" : "No, don't do it", () => send({ yes: false, contents_hash: now.contents_hash }))),
      halted, message);
    tick();
  }
  /** Only the words about the time change here. */
  function tick() {
    if (outcome(now)) return;
    hint(); halted.hidden = unsure || !stopped();
    const t = unsure ? null : left(now.expires_at);
    say(time, unsure ? "No time limit" : t?.text ?? "Time limit not known");
    if (t?.over && now.can_answer && !busy) lock(true);
  }
  draw(); tick();
  return { el, tick, id: r.id, get waiting() { return !outcome(now); },
    news(fresh) { if (busy || outcome(now)) return; if (outcome(fresh)) { now = fresh; draw(); } else if (fresh.contents_hash !== now.contents_hash || fresh.can_answer !== now.can_answer) changed(); } };
}

const typed = (event) => event.type === "proposal.made";
/** Over what stands there to be read. "Nobody has acted on" is only said when no answer and nothing unclear is among it. */
export const toReadTitle = (list) => (list.some((x) => typed(x.event) || ["unclear", "answer"].includes(x.why)) ? "For you to read" : "Reports nobody has acted on");
/** Why it stands there. An answer is only called an answer: whether it is about health is said only where that is unclear. */
export const becauseOf = ({ event, why, responsible }) => ({ stopped: "Came in while the engine was stopped", jump: "The replay jumped over it", told: "Read by the engine, nothing done", unclear: typed(event) ? "Typed for a proposal" : event.type === "reply.received" && "An answer to a message", answer: "An answer to a message", nobody: `Not looked at yet${responsible ? `, with ${who(responsible)}` : ""}` })[why];
/** Marks one report or answer as seen. */
export function seenButton(event, text, done = () => {}) {
  const said = h("span", { class: "meta", role: "status" }), b = h("button", { class: "dg-btn", type: "button", "aria-label": `Mark as seen: ${text}`, onclick: async () => {
    if (b.disabled) return; b.disabled = true;
    try { await post("/api/unseen/" + encodeURIComponent(event.id), { seen: true }); b.hidden = true; say(said, "Seen"); done(); } catch (e) { b.disabled = false; say(said, e.message); }
  } }, "Seen");
  return [b, said];
}

export function waiting(root, { feed, me }) {
  let cards = [], items = [], shown = new Set(), limit = PAGE, timer, alive = true, asked = 0, owed = false, newReports = false, offered = 0;
  const head = h("h1", { class: "dg-title", tabindex: "-1" }, "Waiting for you"), lead = h("p", { class: "dg-lead" }, "Loading the requests…"), news = h("button", { class: "dg-btn news off", type: "button", disabled: true, onclick: () => load(true) }, "Up to date");
  const mine = h("div", { class: "stack-wide" }), old = h("div", { class: "stack-wide" }), broken = h("div", { class: "stack-wide" }), others = h("div", { class: "stack-wide" }), earlier = h("div", { class: "stack-wide" });
  set(root, h("div", { class: "page-head with-news" }, h("div", null, head, lead), news), mine, old, broken, others, earlier);
  const stopped = () => Boolean(feed.status) && (feed.status.mode?.value ?? "stopped") === "stopped";
  const sending = () => nobodyGets(feed.status);
  /** What a person wrote at the beginning of the story, if it is known here. */
  const source = (chain) => { const e = feed.book.stories.get(chain)?.find((x) => x.id === chain), s = e && step(e); return s?.quote ? s : null; };
  const row = (title, sub, side, href) => h("li", null, h(href ? "a" : "div", { class: "row", href }, h("span", { class: "row-main" }, h("b", null, title), sub && h("span", { class: "row-sub" }, sub)), h("span", { class: "row-side" }, side)));

  function draw(answered) {
    const forMe = items.filter((r) => r.can_answer), rest = items.filter((r) => !r.can_answer);
    shown = new Set(items.map((r) => r.id));
    cards = forMe.slice(0, limit).map((r, i) => request(r, { open: i === 0, refresh: load, stopped, source, sending }));
    say(lead, forMe.length ? (forMe.length === 1 ? `Until you answer, ${missing(forMe[0].action?.id ?? "", forMe[0].to)}.` : `${forMe.length} requests, the most urgent first. Until you answer, they aren't done.`) : "Nothing is waiting for your answer. When an agent needs your yes or no, it appears here.");
    set(mine, cards.map((c) => c.el), forMe.length > limit && h("div", null, h("button", { class: "dg-btn", type: "button", onclick: () => more(forMe) }, `Show ${Math.min(PAGE, forMe.length - limit)} more of ${forMe.length}`)));
    set(others, rest.length > 0 && card(h("h2", { class: "dg-h2" }, "Waiting for somebody else"), h("ol", { class: "rows" }, rest.map((r) => row(deedOf(r), notYou(r, me.person, feed.book.stories.get(r.chain)), h("span", { class: "meta" }, left(r.expires_at)?.text ?? ""), "#/story/" + encodeURIComponent(r.chain))))));
    set(earlier, answered.length > 0 && card(h("h2", { class: "dg-h2" }, "Earlier answers"), h("ol", { class: "rows" }, answered.map((r) => { const o = outcome(r); return row(deedOf(r), o?.text, state({ kind: { success: "good", warning: "warn", info: "plain" }[o?.kind] ?? "plain", word: o?.word ?? "Not known" }), "#/story/" + encodeURIComponent(r.chain)); }))));
  }
  /** More cards go below the ones that are there. */
  function more(forMe) {
    const next = forMe.slice(limit, limit + PAGE).map((r) => request(r, { open: false, refresh: load, stopped, source, sending }));
    limit += PAGE; cards.push(...next); const foot = mine.lastElementChild; foot.before(...next.map((c) => c.el)); next[0]?.el.querySelector("summary").focus();
    if (forMe.length > limit) say(foot.firstChild, `Show ${Math.min(PAGE, forMe.length - limit)} more of ${forMe.length}`); else foot.remove();
  }
  function reports(list) {
    set(old, list.length > 0 && card(h("h2", { class: "dg-h2" }, toReadTitle(list)), h("p", { class: "dg-lead" }, "Please read them and decide yourself whether something is needed. Nothing is sent when you mark one as seen."),
      h("ol", { class: "rows" }, list.map(({ event, why, text, responsible, health }) => {
        const s = text && why === "told" ? { text, quote: step(event).quote } : step(event), because = becauseOf({ event, why, responsible });
        return h("li", { class: "row" }, h("span", { class: "row-main" }, health && h("span", { class: "health-mark" }, icon("warning"), why === "unclear" ? HEALTH.maybe : "May be about a child's health"), h("b", { class: "whole" }, s.text), s.quote && h("span", { class: "row-sub clamp" }, s.quote), h("span", { class: "meta" }, [because, step(event).note, moment(event.at)].filter(Boolean).join(", ")), h("span", null, storyLink(event))), h("span", { class: "row-side" }, seenButton(event, s.text, () => feed.read(true))));
      }))));
  }
  /** Events one part of the engine failed on again and again. Only national and state can decide about them. */
  function parked(list) {
    set(broken, list.length > 0 && card(h("h2", { class: "dg-h2" }, "The engine gave up on these"), h("p", { class: "dg-lead" }, "One part of the engine failed on them several times. Let it try again, or settle it yourself; then the engine leaves it alone."),
      h("ol", { class: "rows" }, list.map((x) => {
        const what = step({ type: x.type, place: x.place, data: {} }).text, said = h("span", { class: "meta", role: "status" }), buttons = [["retry", "Try again", "The engine tries again"], ["settle", "I'll settle it", "Settled by you"]].map(([how, label, done]) => h("button", { class: "dg-btn", type: "button", "aria-label": `${label}: ${what}`, onclick: async () => {
          if (buttons[0].disabled) return; for (const b of buttons) b.disabled = true;
          try { const r = await post("/api/parked/" + encodeURIComponent(x.event), { handler: x.handler, how }); if (!r.ok) throw new Error("That didn't work. It is still open."); for (const b of buttons) b.hidden = true; say(said, done); } catch (e) { for (const b of buttons) b.disabled = false; say(said, e.message); }
        } }, label));
        return h("li", { class: "row" }, h("span", { class: "row-main" }, h("b", null, what), h("span", { class: "meta" }, x.since ? `Since ${own(x.since)}, your time` : "Since when isn't known"), x.chain && h("span", null, storyLink(x))), h("span", { class: "row-side" }, h("span", { class: "choices" }, buttons), said));
      }))));
  }
  function offer(n) { offered = n; const none = n === 0 && !newReports; news.disabled = none; news.classList.toggle("off", none); say(news, n ? `${n} new` : newReports ? "New reports" : freshness(feed)); }
  /** `owed`: a load that was to draw the page and was overtaken by a later one. The later one then draws, otherwise the page would stay empty. */
  async function load(show) {
    show = owed = Boolean(show) || owed; const turn = ++asked;
    try {
      const [a, u, p] = await Promise.all([get("/api/approvals"), show ? get("/api/unseen") : null, show && me.may.mode ? get("/api/parked") : null]);
      if (!alive || turn !== asked) return;
      owed = false;
      const sorted = [...a.items].sort((x, y) => (Date.parse(x.expires_at) || Infinity) - (Date.parse(y.expires_at) || Infinity));
      if (show) { items = sorted; limit = PAGE; draw(a.answered ?? []); reports(u.items); parked(p?.items ?? []); }
      else for (const c of cards) { const r = [...a.items, ...(a.answered ?? [])].find((x) => x.id === c.id); if (r) c.news(r); }
      const n = a.items.filter((r) => !shown.has(r.id)).length;
      if (show) newReports = false;
      offer(n);
    } catch (e) {
      if (!alive || turn !== asked) return;
      owed = false;
      if (show) { set(mine, alertBox("error", "The requests can't be shown", h("p", null, e.message), h("div", null, h("button", { class: "dg-btn", type: "button", onclick: () => load(true) }, "Try again")))); say(lead, "It isn't known whether something is waiting for you."); }
    }
  }
  /** A new report to read is offered like a new request: behind the button. */
  function offerReports() { newReports = true; offer(0); }
  if (feed.loaded) load(true);
  const clock = setInterval(() => cards.forEach((c) => c.tick()), 1000);
  const later = () => { clearTimeout(timer); timer = setTimeout(() => load(false), 300); };
  let count = feed.status?.waiting_for_me, unread = feed.status?.unseen_reports;
  return {
    link: () => offer(offered),
    stories: (e) => { if (e.detail?.fresh && !cards.length) load(true); else if (e.detail?.fresh || /^action\./.test(e.detail?.event?.type ?? "")) later(); },
    status: () => { if (feed.status.waiting_for_me !== count) { count = feed.status.waiting_for_me; later(); } if (feed.status.unseen_reports > unread) offerReports(); unread = feed.status.unseen_reports; },
    end: () => { alive = false; clearInterval(clock); clearTimeout(timer); },
  };
}
