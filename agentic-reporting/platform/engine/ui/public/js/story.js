// One story from the first event to the result. New steps are added at the end; nothing that is already there moves.
import { h, set, say, card, quote, alertBox, state, icon, newKey } from "./dom.js";
import { typedHint } from "./typed.js";
import { get, post } from "./api.js";
import { steps, story as summary, place, longPlace, who, startedBy, busy, decided, inVain, unanswered, HEALTH, cameIn, minor, LEVELS, DECIDED, notAnswered, stateFor, byAsked, byPhone } from "./words.js";
import { facts } from "./facts.js";
import { collected } from "./calls.js";
import { ways } from "./sending.js";
import { caring } from "./care.js";
import { proposeLink } from "./propose.js";
import { moment, clock, day, range } from "./time.js";

/** What still waits for a yes stands last, so that it isn't lost between things already done. */
export function openLast(list, events) {
  const open = (e) => ["action.asked", "action.escalated"].includes(e.type) && !events.some((x) => x.data?.action_id === e.data.action_id && /^action\.(approved|rejected|expired|refused)$/.test(x.type ?? ""));
  return [...list.filter((s) => !open(s.event)), ...list.filter((s) => open(s.event)).map((s) => ({ ...s, open: true }))];
}
/** The inner workings go into one line that opens. It stands where the first of them was, so it never moves when another one comes. */
export function fold(list, events) {
  const more = list.filter((s) => minor(s, events)); if (!more.length) return list;
  const at = list.indexOf(more[0]); return list.flatMap((s, i) => (i === at ? [{ event: { id: "more", at: s.event.at }, more }] : more.includes(s) ? [] : [s]));
}
const code = (label, value) => value != null && value !== "" && h("div", null, h("dt", null, label), h("dd", null, value));

const LATE_MS = 6000;
export function story(root, { feed, me, draft }, chain) {
  const typed = new Map();
  let soon, drawn = [], replies = new Set(), alive = true, lastDay = null;
  const same = (w) => w?.role === me.person.role && (w.place ?? null) === (me.person.place ?? null);
  const act = h("div", { class: "act" }), title = h("h1", { class: "dg-title", tabindex: "-1" }, "Loading the story…"), stand = h("div", { class: "stand" }), line = h("ol", { class: "steps-line" });
  const careBox = h("div", { class: "care-slot" }), rest = h("div", { class: "rest" }); let careWords = "";
  const glance = h("dl", { class: "facts" }), tech = h("div", { class: "tech" }), body = h("div");
  set(root, h("nav", { class: "dg-crumbs", "aria-label": "You are here" }, h("ol", null, h("li", null, h("a", { href: "#/live" }, "Live")), h("li", { "aria-current": "page" }, "One story"))), h("div", { class: "page-head with-news" }, title, act), rest, body);

  function reply(id, to) {
    const kept = draft?.[id]; let key = kept?.key ?? newKey(), busy = false;
    const field = h("input", { class: "dg-input", name: "reply", maxlength: "1000", value: kept?.text, autocomplete: "off", "aria-describedby": `typed-${id}`, "aria-label": same(to) ? "Your answer" : `Answer as ${who(to)}`, oninput: () => { key = newKey(); } }), send = h("button", { class: "dg-btn", type: "submit" }, "Send answer"), said = h("div", { class: "said", role: "status" });
    typed.set(id, () => (field.value.trim() ? { text: field.value, key } : null));
    return h("details", { class: "reply", "data-reply": id, open: Boolean(kept), "data-mine": same(to) ? "yes" : null }, h("summary", null, same(to) ? "Answer this message" : `Try it out: answer as ${who(to)}`), h("form", { onsubmit: async (ev) => {
      ev.preventDefault(); if (busy || !field.value.trim()) return field.focus();
      busy = true; send.disabled = true;
      try { await post("/api/reply", { action_id: id, text: field.value.trim(), key }); field.value = ""; key = newKey(); set(said, h("p", null, "Received. The answer appears at the end of the story.")); }
      catch (e) { set(said, alertBox("error", "Not confirmed", h("p", null, e.message))); }
      finally { busy = false; send.disabled = false; }
    } }, typedHint(`typed-${id}`), h("div", { class: "reply-row" }, field, send), said));
  }
  /** What a limit held back: the message only names the first of it, the complete list is fetched when somebody opens it. */
  function heldBack(id, open) {
    const box = h("div", { class: "stack" }); let asked = false;
    const load = async () => {
      set(box, h("p", { class: "dg-hint" }, "Loading the list…"));
      try {
        const r = await get("/api/held/" + encodeURIComponent(id));
        set(box, h("p", { class: "dg-hint" }, [`${r.total} held back in all.`, r.outside > 0 && `${r.outside} of them outside your area, so they aren't listed.`].filter(Boolean).join(" ")),
          h("ol", { class: "rows held" }, r.items.map((x) => h("li", null, h("a", { class: "row", href: "#/story/" + encodeURIComponent(x.chain) }, h("span", { class: "row-main" }, h("b", null, `${x.matter.replace(/^./, (c) => c.toUpperCase())}, ${place(x.place)}`), h("span", { class: "meta" }, `${x.action}, ${moment(x.at)}`)))))));
      } catch (e) { asked = false; set(box, alertBox("error", "The list can't be shown", h("p", null, e.message), h("div", null, h("button", { class: "dg-btn", type: "button", onclick: load }, "Try again")))); }
    };
    return h("details", { class: "reply", open, ontoggle: (ev) => { if (ev.target.open && !asked) { asked = true; load(); } } }, h("summary", null, "See everything that was held back"), box);
  }
  /** The list as it should be: what is there stays the same element, what is new goes in at its place. */
  function sync(into, list) {
    const next = new Set(list.map((x) => x.event.id)), have = new Map();
    for (const li of [...into.children]) if (next.has(li.dataset.id)) have.set(li.dataset.id, li); else li.remove();
    list.forEach((x, i) => {
      const old = have.get(x.event.id), li = old ?? item(x); if (old && x.event.at) lastDay = day(x.event.at);
      if (into.children[i] !== li) into.insertBefore(li, into.children[i] ?? null);
      if (x.busy) say(li.querySelector(".step-text"), `${x.busy}…`);
      if (x.more) { const before = lastDay, n = x.more.length; say(li.querySelector(".more-count"), `${n} more ${n === 1 ? "step" : "steps"}`); sync(li.querySelector(".more-steps"), x.more); lastDay = before; }
    });
  }
  function item(s) {
    if (s.busy) return h("li", { "data-id": s.event.id, class: "now" }, h("div", { class: "step" }, h("span", { class: "meta step-time" }, "Now"), h("div", { class: "stack" }, h("p", { class: "step-text", role: "status" }))));
    if (s.more) {
      const today = s.event.at ? day(s.event.at) : null, isNew = today && today !== lastDay; if (isNew) lastDay = today;
      return h("li", { "data-id": s.event.id, class: "folded" }, isNew && h("p", { class: "step-day" }, today), h("div", { class: "step" }, h("span", { class: "meta step-time" }, s.event.at ? clock(s.event.at) : ""), h("div", { class: "stack" }, h("details", { class: "more" }, h("summary", null, h("span", { class: "more-count" }), icon("down")), h("ol", { class: "more-steps" })))));
    }
    const e = s.event, d = e.data ?? {}, today = e.at ? day(e.at) : null, isNew = today && today !== lastDay;
    if (isNew) lastDay = today;
    return h("li", { "data-id": e.id, class: s.foreign ? "foreign" : null }, isNew && h("p", { class: "step-day" }, today),
      h("div", { class: "step" }, h("span", { class: "meta step-time" }, e.at ? clock(e.at) : ""), h("div", { class: "stack" },
        h("p", { class: "step-text" }, e.id === chain && s.quote ? (e.type === "proposal.made" ? "What was proposed" : "What was reported") : e.id === e.chain && e.chain !== chain && s.quote ? "Reported again" : s.text), s.quote && quote(s.quote, d), s.note && h("p", { class: "caution" }, icon("warning"), s.note), s.why && h("p", { class: "why" }, s.why), ways(e).map((w) => h("p", { class: w.bad ? "caution" : "meta" }, w.bad && icon("warning"), w.text)), s.link && s.link.chain !== chain && h("p", null, h("a", { class: "dg-link", href: "#/story/" + encodeURIComponent(s.link.chain) }, s.link.words)), s.facts?.length > 0 && facts(s.facts),
        e.type === "call.collected" && d.reports?.length > 0 && collected(d.reports, () => drawn),
        e.type === "action.done" && d.collected && heldBack(d.action_id, same(d.to)),
        ["action.done", "action.alerted", "call.ringing"].includes(e.type) && replies.has(d.action_id) && d.to && reply(d.action_id, d.to))));
  }
  const myReply = () => line.querySelector(":scope > li:not(.folded) .reply[data-mine]") ?? line.querySelector(".reply[data-mine]");
  const replyTo = (id) => line.querySelector(`.reply[data-reply="${CSS.escape(id)}"]`);
  const openReply = (r) => { const inside = r.closest(".more"); if (inside) inside.open = true; r.open = true; r.querySelector("input").focus(); };
  const EARLY = ["Not looked at yet", "Received", "Being checked", "Checked", "Not followed up"];
  function draw(events) {
    clearTimeout(soon); drawn = events;
    const s = summary(chain, events), all = openLast(steps(events), events), ask0 = all.some((x) => x.open), doing = ask0 || !feed.connected ? null : busy(events, { now: Date.now() + feed.skew, stopped: !feed.status || (feed.status.mode?.value ?? "stopped") === "stopped" });
    const list = doing ? [...all.filter((x) => !x.quiet), { event: { id: "now" }, busy: doing }] : all;
    if (doing) { soon = setTimeout(() => { if (alive) draw(drawn); }, 3000); if (EARLY.includes(s.state.word)) s.state = { kind: "plain", word: "Being checked" }; }
    say(title, s.title); document.title = `${s.title} | Campaign live`;
    set(stand, state(stateFor(s, feed.answers(chain).length > 0)), s.duty && h("span", { class: "meta" }, `With ${who(s.duty)}`));
    const sign = JSON.stringify([s.healthOpen, s.care, s.mine]); if (sign !== careWords) { careWords = sign; set(careBox, caring(s, me, load)); }
    set(glance, code("Where", s.place ? longPlace(s.place) : "Not known"), code("When", range(s.from, s.to)), s.again > 0 && code("Reported again", s.again === 1 ? "Once" : `${s.again} times`), code("Starts from", cameIn(events)), events.some((e) => e.data?.demo_example) && code("Example", "Added for the demo"), events.some((e) => e.type === "action.done" && e.stand_in && !ways(e).length) && code("Messages", "Simulated. They stand here and reach nobody."));
    // Keep what is there; only a line that no longer belongs goes, and only at the end.
    lastDay = null; sync(line, fold(list, events));
    for (const li of line.children) li.classList.toggle("open-ask", list.find((x) => x.event.id === li.dataset.id)?.open === true);
    const ask = list.find((x) => x.open && same(x.event.data.waits_for) && !startedBy(x.event.data.waits_for, events)), mine = myReply(), said = ask ? [] : decided(events), vain = inVain(events), wants = ask ? "ask" : said.length ? `said ${JSON.stringify(said)}` : mine && !events.some((e) => byAsked(e) || byPhone(e)) ? "reply" : "", others = events.some((e) => e.type === "reply.received" && !byAsked(e));
    // Without a yes and without anything to answer here, the head still says that a story may be about health: its message may have failed.
    // After a yes or no the head says so. What else is open is a small link with its own name; only a health message nobody has dealt with stays large.
    const left = said.length || !wants ? unanswered(events).filter((m) => replyTo(m.id)) : [], alarm = s.healthOpen && (said.length || !wants || others) ? HEALTH[s.health] : null, open = alarm && notAnswered(events), sign2 = JSON.stringify([left, alarm, open, vain]);
    if (rest.dataset.has !== sign2) {
      rest.dataset.has = sign2; const go = (m, cls) => h("button", { class: cls, type: "button", onclick: () => openReply(replyTo(m.id)) }, m.name), first = alarm && left.find((m) => m.health), small = left.filter((m) => m !== first);
      // The health message comes first: several stopped requests above it would push it below the edge of a phone.
      set(rest, alarm && h("div", { class: "alarm", "data-kind": s.health === "yes" ? "yes" : "maybe" }, h("p", null, icon("warning"), h("b", null, `${alarm}. `), open), first && go(first, "dg-btn")), vain.map((o) => h("div", { class: "alarm vain", "data-kind": "maybe" }, h("p", null, icon("warning"), h("b", null, `${o.name}: ${{ stopped: "stopped, not sent", failed: "not sent", not_arrived: "didn't arrive" }[o.end]}. `), o.reason))), small.length > 0 && h("p", { class: "also" }, h("span", null, "Also open: "), small.map((m) => go(m, "linklike"))));
    }
    if (act.dataset.wants !== wants) {
      act.dataset.wants = wants;
      set(act, wants === "ask" && h("a", { class: "dg-btn dg-btn-primary", href: "#/waiting" }, "Answer it"), wants === "reply" && h("button", { class: "dg-btn dg-btn-primary", type: "button", onclick: () => openReply(myReply()) }, "Answer it"),
        said.length > 0 && h("div", { role: "status", class: "stack" }, said.map((o) => h("p", { class: "decided", "data-end": o.end }, icon(["sent", "going"].includes(o.end) ? "success" : o.end === "no" ? "info" : "warning"), h("span", null, h("b", null, o.text), h("span", { class: "meta" }, [said.length > 1 && o.name, moment(o.at)].filter(Boolean).join(", ")))))));
    }
    for (const e of events) if (!tech.querySelector(`[data-id="${CSS.escape(e.id)}"]`)) tech.append(details(e));
  }
  const details = (e) => h("dl", { class: "tech-item", "data-id": e.id }, h("div", { class: "tech-head" }, h("dt", { class: "visually-hidden" }, "Step"), h("dd", null, e.foreign ? "A step outside your area" : e.type)), !e.foreign && [code("Time", moment(e.at)), code("From", e.source), code("Rule", e.data?.rule), code("Agent", e.data?.agent),
    code("Level", e.data?.level && `${LEVELS[e.data.level] ?? e.data.level}${e.data.decided_by ? `, set by ${DECIDED[e.data.decided_by] ?? e.data.decided_by}` : ""}`), code("Place", e.place), code("Follows from", (e.causes ?? [e.cause]).filter(Boolean).join(", ")), code("Id", e.id)]);

  let held = false, late = null, note = null, fault = null; // note: a card that stands in for the story until it is there
  /** The story is there, the engine's status isn't: say so instead of loading forever. It opens by itself when the status comes. */
  function waits() {
    if (!alive || !held) return;
    say(title, "The story isn't open yet"); fault = null; note = card(h("p", { role: "status" }, "The engine doesn't answer at the moment. The story opens by itself as soon as it does."), h("div", null, h("a", { class: "dg-btn", href: "#/live" }, "Back to Live"))); set(body, note);
  }
  async function load() {
    let r;
    try { r = await get("/api/chain/" + encodeURIComponent(chain)); }
    catch (e) {
      if (!alive || (body.firstChild && !note)) return; // a story that is showing stays
      clearTimeout(late); late = null; held = e.status !== 404; if (note && fault === e.message) return; // tried again with every sign of life from the engine
      fault = e.message;
      say(title, e.status === 404 ? "This story can't be shown" : "The story can't be loaded");
      note = card(h("p", { role: "alert" }, e.message), h("div", { class: "dg-row" }, held && h("button", { class: "dg-btn", type: "button", onclick: load }, "Try again"), h("a", { class: "dg-btn", href: "#/live" }, "Back to Live"))); return void set(body, note);
    }
    if (!alive) return;
    if (!feed.status) { held = true; return void (late ??= setTimeout(waits, LATE_MS)); } // which ways only preview is said by the status; without it a step would claim more than was sent
    held = false; clearTimeout(late); if (note) { note = fault = null; set(body); } // from here on a fault is a fault of this page and must show up, not vanish in a catch
    replies = new Set(me.may.capture ? r.can_reply ?? [] : []);
    feed.book.whole(chain, r.events);
    if (!body.firstChild) set(body, h("div", { class: "split story" }, card(line), h("div", { class: "stack-wide" }, card(stand, careBox, glance, proposeLink(chain)), h("details", { class: "dg-card" }, h("summary", null, h("b", { class: "sum" }, "Details for specialists"), icon("down")), tech))));
    draw(r.events);
    if (draft) { draft = null; for (const d of line.querySelectorAll(".reply[open]")) { const more = d.closest(".more"); if (more) more.open = true; } }
  }
  load();
  let timer;
  return {
    stories: (e) => { if (e.detail?.fresh || feed.book.stories.get(chain)?.includes(e.detail?.event) || e.detail?.event?.data?.joined?.chain === chain) { clearTimeout(timer); timer = setTimeout(load, 150); } },
    draft: () => { const all = [...typed].map(([id, read]) => [id, read()]).filter(([, v]) => v); return all.length ? Object.fromEntries(all) : null; },
    status: () => { if (held) { held = false; load(); } },
    link: () => { if (drawn.length) draw(drawn); },
    unread: () => { if (drawn.length) draw(drawn); },
    end: () => { alive = false; clearTimeout(late); clearTimeout(timer); clearTimeout(soon); },
  };
}
