/*
 * The chat of the Shared Health Campaign Calendar. Put it in any page:
 *   <script type="module" src="https://<address>/assistant/campaign-assistant.js"></script>
 *   <campaign-assistant></campaign-assistant>               a button that opens the chat
 *   <campaign-assistant mode="panel"></campaign-assistant>  fills the box it is put in
 *
 * Give it a name with  name="...". Without one it is called by what it does.
 * Tell it what is open on the page, so that "here" works:  element.context = { place: 'Kanam' }
 * Its language is the one the page has in <html lang>, also when that changes, until the person picks another. The seven languages of the list are ready.
 * After each answer the page gets "campaign-assistant:answer" with { campaignIds, filter }. An answer never changes the page by itself.
 * A page that can go to a month or open a campaign says so with the attribute "shows". Then cards have a button, and the page gets
 * "campaign-assistant:show" with { day, filter } or "campaign-assistant:open" with { id }. With shows="campaigns" it only opens campaigns.
 * The chat closes when a campaign is opened, so that the page can be read. The talk stays, also when the element is moved to another page.
 * The button that opens the chat appears only once the service has answered. "hidden" on the element hides everything and keeps the talk.
 */
import { el, icon } from './parts/dom.js';
import { face } from './parts/face.js';
import { STYLE } from './parts/style.js';
import { checked, draw, monthOf, readAt } from './parts/views.js';
import { wordsFor } from './parts/words.js';
import { canSay, hush, sayAloud } from './parts/speak.js';
import { createVoice, SPOKEN } from './parts/voice.js';

const HOME = new URL('.', import.meta.url).href.replace(/\/$/, '');
const memory = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage is off */ } } };

const pageLanguage = () => document.documentElement.lang.slice(0, 2).toLowerCase();
// The language picked in the chat holds until the page changes to another one. Then the chat follows the page.
function startsIn() {
  const [picked, page] = (memory.get('campaign-assistant-language') ?? '').split('|');
  if (page === pageLanguage() && SPOKEN.some(([v]) => v === picked)) return picked;
  return SPOKEN.find(([v]) => v.slice(0, 2) === pageLanguage())?.[0] ?? 'en-IN';
}

const FULL = '(max-width:560px),(max-height:480px)';

class CampaignAssistant extends HTMLElement {
  #context = null;
  // A page may set this before the script has loaded.
  constructor() { super(); if (Object.hasOwn(this, 'context')) { const early = this.context; delete this.context; this.#context = early; } }
  get context() { return this.#context; }
  set context(page) { const before = this.here; this.#context = page; if (this.shadowRoot && this.here !== before) this.moved(); }
  // The place on the screen, which "here" means.
  get here() { return typeof this.#context?.place === 'string' ? this.#context.place.trim() : ''; }
  static observedAttributes = ['hidden'];
  attributeChangedCallback() { if (this.hidden && this.box) this.quiet(); }

  connectedCallback() {
    // Put back on the page after a page change: the talk is still here.
    if (this.shadowRoot) { if (this.opener?.hidden && this.box.hidden) this.ready(); return; }
    this.base = (this.getAttribute('base') || HOME).replace(/\/$/, '');
    this.panel = this.getAttribute('mode') === 'panel';
    this.voice = createVoice();
    this.log = el('div', { class: 'log', tabindex: '0', role: 'region', });
    this.told = el('p', { class: 'sr', role: 'status' });
    this.input = el('textarea', { rows: 1, maxlength: 600, enterkeyhint: 'send', dir: 'auto', oninput: () => this.fit() });
    this.send = el('button', { class: 'send', type: 'submit' }, icon('send'));
    this.hint = el('span', { class: 'fine', role: 'status' });
    this.mic = this.voice.can && el('button', { class: 'tool mic', type: 'button', onclick: () => this.listen() }, icon('mic'));
    this.spoken = el('select', { onchange: () => { memory.set('campaign-assistant-language', `${this.spoken.value}|${pageLanguage()}`); this.speaks(); } }, SPOKEN.map(([v, t]) => el('option', { value: v, text: t })));
    this.spoken.value = startsIn();
    new MutationObserver(() => { const now = startsIn(); if (now !== this.spoken.value) { this.spoken.value = now; this.speaks(); } }).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
    const form = el('form', { onsubmit: (e) => { e.preventDefault(); if (this.busy) this.stop(); else this.ask(this.input.value); } },
      el('div', { class: 'ask' }, el('div', { class: 'line' }, this.input, this.mic), this.send), el('div', { class: 'say' }, this.hint, this.help = el('button', { class: 'help', type: 'button', hidden: true, onclick: () => this.reachOut() })));
    this.box = el('section', { class: `box${this.panel ? '' : ' float'}`, hidden: !this.panel, ...(this.panel ? {} : { role: 'dialog' }) },
      el('header', {}, face(40), el('div', { class: 'who-am-i' }, this.heading = el('h2'), this.under = el('span', { class: 'role' })), el('span', { class: 'lang' }, this.code = el('span', { 'aria-hidden': 'true' }), this.spoken), this.fresh = el('button', { class: 'tool', type: 'button', onclick: () => this.restart() }, icon('fresh')),
        this.panel ? null : this.shut = el('button', { class: 'tool', type: 'button', onclick: () => this.toggle(false) }, icon('close'))),
      this.log, this.told, form);
    this.opener = this.panel ? null : el('button', { class: 'open', type: 'button', hidden: true, onclick: () => this.toggle(true) }, face(44), el('span'));
    this.attachShadow({ mode: 'open' }).append(el('style', { text: STYLE }), ...[this.opener, this.box].filter(Boolean));
    this.input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!this.busy) this.ask(this.input.value); } });
    this.box.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !this.panel) this.toggle(false); if (e.key === 'Tab') this.stayInside(e); });
    // What is typed here is not a shortcut of the page. Ctrl and Cmd still are.
    for (const kind of ['keydown', 'keypress', 'keyup']) this.addEventListener(kind, (e) => { if (!e.ctrlKey && !e.metaKey) e.stopPropagation(); });
    this.paint();
    if (this.panel) this.restart(false); else this.ready();
  }

  // No button for a chat that cannot answer. It is tried again quietly, so a restart of the service needs no reload.
  async ready() {
    const up = await fetch(`${this.base}/v1/health`, { signal: AbortSignal.timeout(6000) }).then((r) => r.ok, () => false);
    if (!this.isConnected) return;
    if (up) this.opener.hidden = !this.box.hidden; else this.later = setTimeout(() => this.ready(), 60000);
  }
  // On a small screen the chat covers the page, so Tab stays in it.
  stayInside(e) {
    if (this.panel || !matchMedia(FULL).matches) return;
    const all = [...this.box.querySelectorAll('button,a[href],select,textarea,input,summary,[tabindex="0"]')].filter((n) => !n.disabled && n.checkVisibility());
    const now = this.shadowRoot.activeElement;
    const next = e.shiftKey ? (now === all[0] ? all.at(-1) : null) : now === all.at(-1) ? all[0] : null;
    if (next) { e.preventDefault(); next.focus(); }
  }
  quiet() { this.voice.drop(); this.micLooks(false); hush(); }

  disconnectedCallback() { clearTimeout(this.later); this.voice?.drop(); hush(); this.call?.abort(); }
  // Puts the words of the chosen language on everything that stays on the screen.
  paint() {
    const t = this.t = wordsFor(this.spoken.value);
    const name = (node, text) => { if (node) { node.title = text; node.setAttribute('aria-label', text); } };
    this.box.lang = t.lang;
    this.box.dir = t.dir;
    const own = this.getAttribute('name')?.trim();
    this.heading.textContent = own || t.title;
    this.under.textContent = t.role;
    this.box.setAttribute('aria-label', own || t.title);
    this.opener?.querySelector('span').replaceChildren(own ? t.askName(own) : t.title);
    this.log.setAttribute('aria-label', t.talk);
    this.input.placeholder = this.here ? t.askPlace(this.here) : t.place;
    this.input.setAttribute('aria-label', t.question);
    this.spoken.setAttribute('aria-label', t.language);
    this.spoken.title = t.language;
    this.code.textContent = this.spoken.value.slice(0, 2).toUpperCase();
    name(this.fresh, t.again);
    name(this.shut, t.close);
    this.help.textContent = t.reach;
    this.hint.textContent = '';
    this.micLooks(false);
    this.fit();
  }
  // The language was changed, here or on the page.
  speaks() {
    this.paint();
    if (this.log.querySelector('.me')) this.reword(); else if (this.log.childElementCount || this.panel) this.restart(false);
  }
  // Another language in the middle of a talk: our own words, cards and buttons change. Questions and the words of an answer stay as they were given.
  reword() {
    if (this.busy) return; // done when the answer is in
    hush();
    const at = this.log.scrollTop;
    this.log.querySelectorAll('*').forEach((n) => { if (n.say) n.textContent = n.say(this.t); });
    this.log.querySelectorAll('article').forEach((n) => n.redo?.());
    this.log.scrollTop = at;
    if (![...this.log.querySelectorAll('article')].at(-1)?.redo) return;
    this.next?.remove();
    this.offer().catch(() => {});
  }
  toggle(open) {
    if (this.getAttribute('mode') === 'panel') return; // it is always open there
    this.box.hidden = !open;
    this.opener.hidden = open;
    this.box.setAttribute('aria-modal', String(open && matchMedia(FULL).matches));
    if (open) { if (!this.log.childElementCount) this.restart(false); this.input.focus({ preventScroll: true }); this.fit(); } else { this.quiet(); this.opener.focus({ preventScroll: true }); }
  }
  fit() {
    this.input.style.height = 'auto';
    this.input.style.height = `${Math.min(this.input.scrollHeight, 130)}px`;
    const label = this.busy ? this.t.stop : this.t.send;
    if (this.send.title !== label) { this.send.title = label; this.send.setAttribute('aria-label', label); this.send.replaceChildren(icon(this.busy ? 'stop' : 'send')); }
    this.send.disabled = !this.busy && !this.input.value.trim();
  }
  // Another place on the screen: said once in a talk, so that it is clear what "here" now means.
  moved() {
    this.paint();
    if (!this.log.querySelector('.me')) { if (this.log.childElementCount) this.restart(false); return; }
    if (this.busy) return;
    this.log.querySelector('.now')?.remove();
    this.next?.remove();
    this.room?.remove();
    const { here } = this;
    this.log.append(this.own({ class: 'words now' }, (t) => t.nowAt(here)));
    this.offer();
  }
  // A line of ours, which can be said again in another language.
  own(looks, say, tag = 'p') { return Object.assign(el(tag, { ...looks, text: say(this.t) }), { say }); }
  // Questions to pick from: at the start, and after an answer those not asked yet.
  async offer() {
    const { t, here } = this;
    const list = this.next = el('ul', { class: 'starts' });
    if (this.room?.isConnected) this.room.before(list); else this.log.append(list);
    const res = await fetch(`${this.base}/v1/suggestions?${new URLSearchParams({ lang: t.lang, ...(here && { place: here }) })}`);
    const said = await res.json();
    list.append(...said.questions.filter((q) => !this.used.has(q)).slice(0, 3).map((q) => el('li', {}, el('button', { type: 'button', text: q, onclick: () => this.ask(q) }))));
    this.settle();
    return said;
  }
  // The room below shrinks as the answer grows.
  settle() { const mine = [...this.log.querySelectorAll('.me')].at(-1); if (this.room?.isConnected && mine) this.room.style.height = `${Math.max(0, this.log.clientHeight - (this.room.offsetTop - mine.offsetTop) - 20)}px`; }
  // The page can listen: ask (a question went out), look (what is being read), answer (done, with the campaigns in it).
  // A page of the site the chat is on: the site may open it here (it calls preventDefault), so that a person stays signed in. Else a new tab.
  go(click, url) {
    if (click.ctrlKey || click.metaKey || click.shiftKey || new URL(url, location.href).origin !== location.origin) return;
    if (this.dispatchEvent(new CustomEvent('campaign-assistant:go', { detail: { url }, bubbles: true, composed: true, cancelable: true }))) return;
    click.preventDefault();
    if (matchMedia(FULL).matches) this.toggle(false);
  }

  tell(detail, what = 'answer') { this.dispatchEvent(new CustomEvent(`campaign-assistant:${what}`, { detail, bubbles: true, composed: true })); }

  async restart(focus = true) {
    this.stop();
    this.talk = null;
    this.asked = '';
    hush();
    const { t } = this;
    this.used = new Set();
    this.rated = new Map();
    this.room = null;
    const hour = new Date().getHours();
    const fine = el('p', { class: 'fine', text: t.fine });
    const { here } = this;
    this.log.replaceChildren(this.own({ class: 'words hello' }, (w) => w.hello(w.greet[hour < 12 ? 0 : hour < 17 ? 1 : 2], here)));
    const asked = this.offer();
    this.log.append(fine);
    this.tell({ campaignIds: null, filter: null });
    this.fit();
    if (focus) this.input.focus();
    try {
      const { words = [], ai, reachOut = null } = await asked;
      this.team = reachOut;
      this.help.hidden = !reachOut;
      this.voice.expect(words);
      if (!ai) fine.textContent = t.noAi;
    } catch { this.next.replaceWith(el('p', { class: 'hint', text: t.offline })); }
  }

  stop() { this.call?.abort(); }

  async ask(words, spoken = false) {
    const question = words.trim();
    if (!question || this.busy) return;
    const { t } = this;
    hush();
    this.busy = true;
    this.input.value = '';
    this.hint.textContent = '';
    this.fit();
    this.log.querySelectorAll('.starts,.hint,.log > .fine:not(.me + .fine),.next').forEach((n) => n.remove());
    this.log.querySelector('.reach')?.remove();
    this.asked = question;
    this.used.add(question);
    this.room?.remove();
    const step = el('p', { class: 'wait', text: t.thinking });
    const live = el('p', { class: 'words', dir: 'auto' });
    const out = el('article', { class: 'it', 'aria-busy': 'true' }, live, step);
    const mine = el('p', { class: 'me', dir: 'auto', text: question });
    // Room below, so the question can sit at the top and nothing moves while the answer is being written.
    const room = this.room = el('div', { class: 'room', style: `height:${Math.max(0, this.log.clientHeight - 120)}px` });
    this.log.append(mine, out, room);
    this.told.textContent = t.looking;
    this.tell({ question }, 'ask');
    this.log.scrollTop = mine.offsetTop - 10;
    const call = new AbortController();
    this.call = call;
    let slow = false;
    const timer = setTimeout(() => { slow = true; call.abort(); }, 75000);
    try {
      const res = await fetch(`${this.base}/v1/ask`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question, talkId: this.talk, page: this.context }), signal: call.signal });
      if (!res.ok) throw Object.assign(new Error((await res.json().catch(() => null))?.error?.message ?? ''), { said: true });
      let answer = null;
      const line = (text) => {
        if (!text.trim()) return;
        const data = JSON.parse(text);
        if (data.step) { this.tell({ look: data.step, place: data.about.place }, 'look'); step.hidden = false; step.textContent = `${t.steps[data.step] ?? t.looking}${data.about.place ? t.inPlace(data.about.place) : ''}`; }
        if ('words' in data) { live.textContent = data.words; step.hidden = Boolean(data.words); }
        if (data.error) throw Object.assign(new Error(data.error.message), { said: true });
        if (data.answer) answer = data.answer;
      };
      let rest = '';
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      for (;;) { const { value, done } = await reader.read(); if (done) break; rest += value; const parts = rest.split('\n'); rest = parts.pop(); parts.forEach(line); }
      line(rest);
      if (!answer) throw new Error('cut off');
      this.talk = answer.talkId;
      if (answer.asked) { this.asked = answer.asked; mine.textContent = answer.asked; mine.after(this.own({ class: 'fine' }, (w) => w.removed)); }
      if (answer.fixed) answer.text = t.fixed[answer.fixed];
      this.fill(out, answer, question);
      out.redo = () => this.fill(out, { ...answer, choices: [], ...(answer.fixed && { text: this.t.fixed[answer.fixed] }) }, question);
      this.told.textContent = answer.text;
      this.tell({ campaignIds: answer.views.length ? answer.campaignIds : null, filter: answer.filter, mode: answer.mode, views: answer.views });
      if (spoken) this.readLast?.();
      if (!answer.choices.length) this.offer().catch(() => {});
    } catch (error) {
      const stopped = call.signal.aborted && !slow;
      const said = !stopped && error.said && error.message;
      const line = said ? el('p', { class: 'fine', text: said }) : this.own({ class: 'fine' }, (w) => (stopped ? w.stopped : w.offline));
      step.remove();
      // The question is not lost: it is back in its box, ready to send.
      if (!stopped && !this.input.value) this.input.value = question;
      out.append(line, el('div', { class: 'row next' }, this.own({ class: 'chip pick', type: 'button', onclick: () => { this.input.value = ''; this.ask(question); } }, (w) => (stopped ? w.askAgain : w.tryAgain), 'button')));
      this.told.textContent = line.textContent;
    } finally {
      clearTimeout(timer);
      out.removeAttribute('aria-busy');
      if (this.call === call) { this.busy = false; this.fit(); if (this.t !== t) this.reword(); }
      this.settle();
    }
  }

  fill(out, a, question) {
    const { t } = this;
    const about = { open: this.hasAttribute('shows') ? (id) => { this.toggle(false); this.tell({ id }, 'open'); } : null };
    const part = [a.stale && a.readAt && el('p', { class: 'late', text: t.oldData(readAt(t, a.readAt)) }), el('p', { class: `words${a.declined ? ' no' : ''}`, dir: 'auto', text: a.text })];
    if (a.cut) part.push(el('p', { class: 'fine', text: t.cut }));
    if (a.message) part.push(...this.message(a.message));
    part.push(...a.views.map((v) => draw(t, v, about)));
    const acts = [];
    const month = about.open && this.getAttribute('shows') !== 'campaigns' && a.views.length === 1 && monthOf(t, a.views[0]);
    if (month) acts.push(el('button', { class: 'link', type: 'button', text: t.seeMonth(month.text), onclick: () => { this.tell({ day: month.day, filter: a.filter }, 'show'); if (matchMedia(FULL).matches) this.toggle(false); } }));
    acts.push(...a.links.map((l) => el('a', { href: l.url, target: '_blank', rel: 'noopener', text: t.links[l.id] ?? l.text, onclick: (e) => this.go(e, l.url) })));
    // Nothing found in the calendar or the guide: a person may know.
    if (this.team && !a.from && !a.choices.length && a.fixed !== 'rude') acts.push(el('button', { class: 'link', type: 'button', text: t.reach, onclick: () => this.reachOut() }));
    if (acts.length) part.push(el('div', { class: 'acts' }, acts));
    if (a.id) part.push(...this.foot(a, question));
    if (a.choices.length) part.push(el('div', { class: 'row next' }, a.choices.map((c) => el('button', { class: 'chip pick', type: 'button', dir: 'auto', text: c, onclick: () => this.ask(c) }))));
    out.replaceChildren(...part.filter(Boolean));
  }

  // One quiet line under the answer. What was checked opens only when asked for.
  foot(a, question) {
    const { t } = this;
    const time = a.readAt ? readAt(t, a.readAt) : '';
    const source = a.from === 'help' ? t.fromHelp : a.from === 'calendar' && time ? t.calendarAt(time) : '';
    const lists = [...new Map(a.views.map((v) => { const rows = checked(t, v); return [JSON.stringify(rows), rows]; })).values()];
    if (lists.length && time) lists.at(-1).push([t.calendarRead, time]);
    if (lists.length && a.mode === 'simple') lists.at(-1).push([t.answeredBy, t.noClaude]);
    const again = el('button', { class: 'link', type: 'button', text: t.change, onclick: () => { this.input.value = question; this.fit(); this.input.focus(); } });
    const how = el('div', { class: 'checked', hidden: true }, lists.map((rows) => el('dl', {}, rows.map(([name, text]) => el('div', {}, el('dt', { text: name }), el('dd', { text }))))), again);
    const open = el('button', { class: 'how', type: 'button', 'aria-expanded': 'false', text: t.how, onclick: () => { how.hidden = !how.hidden; open.setAttribute('aria-expanded', String(!how.hidden)); if (!how.hidden) how.scrollIntoView({ block: 'nearest' }); } });
    const line = el('div', { class: 'foot' }, lists.length ? open : el('span', { class: 'fine', text: source }));
    this.readLast = null;
    if (canSay && a.text) {
      let reading = false;
      let paused = false; // stopped halfway, to go on from the sentence at `place`
      let place = 0;
      const looks = (on) => {
        reading = on;
        words()?.classList.toggle('reading', on);
        b.replaceChildren(icon(on ? 'pause' : paused ? 'play' : 'sound', 18), on ? t.pauseReading : paused ? t.goOnReading : t.readAloud);
        stop.hidden = !on && !paused;
      };
      const words = () => line.parentElement?.querySelector('.words');
      const read = () => {
        const from = paused ? place : 0;
        paused = false;
        looks(true);
        sayAloud(a.text, this.spoken.value, (problem) => { looks(false); if (!paused) words()?.replaceChildren(a.text); if (problem) this.hint.textContent = t.noSpeaker; }, (part, word, at) => {
          place = at;
          const inside = word ? [a.text.slice(part.from, word.from), el('mark', { text: a.text.slice(word.from, word.to) }), a.text.slice(word.to, part.to)] : [a.text.slice(part.from, part.to)];
          words()?.replaceChildren(a.text.slice(0, part.from), el('span', { class: 'said' }, inside), a.text.slice(part.to));
        }, from);
      };
      const b = el('button', { class: 'listen', type: 'button', onclick: () => { if (!reading) { read(); return; } paused = true; hush(); } });
      const stop = el('button', { class: 'listen', type: 'button', onclick: () => { const was = paused; paused = false; place = 0; if (reading) { hush(); return; } if (was) { looks(false); words()?.replaceChildren(a.text); b.focus(); } } }, icon('stop', 18), t.stopReading);
      looks(false);
      line.prepend(b, stop);
      this.readLast = read;
    }
    const why = el('div', { class: 'row', hidden: true }, el('span', { class: 'fine', text: t.why }), Object.entries(t.reasons).map(([reason, text]) => el('button', { class: 'chip', type: 'button', text, onclick: async () => { if (await rate(false, reason)) why.replaceChildren(el('span', { class: 'fine', text: t.thanks })); } })));
    const rate = async (useful, reason) => (await fetch(`${this.base}/v1/answers/${a.id}/rating`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ useful, reason }) }).catch(() => null))?.ok;
    const thumbs = [['up', true, t.useful], ['down', false, t.notUseful]].map(([name, useful, label]) => el('button', { class: 'tool', type: 'button', 'aria-label': label, title: label, 'aria-pressed': String(this.rated.get(a.id) === useful), onclick: async (e) => {
      const me = e.currentTarget;
      const on = me.getAttribute('aria-pressed') !== 'true';
      if (!await rate(on ? useful : null)) return;
      thumbs.forEach((b) => b.setAttribute('aria-pressed', String(on && b === me)));
      this.rated.set(a.id, on ? useful : null);
      why.hidden = !(on && !useful);
      thanks.hidden = !(on && useful);
    } }, icon(name, 18)));
    line.append(...thumbs);
    const thanks = el('p', { class: 'fine', role: 'status', hidden: true, text: t.thanks });
    return [line, how, why, thanks];
  }

  message(text) {
    const { t } = this;
    const copy = el('button', { class: 'link', type: 'button', text: t.copy, onclick: async () => { try { await navigator.clipboard.writeText(text); copy.textContent = t.copied; } catch { copy.textContent = t.select; } } });
    return [el('div', { class: 'note', dir: 'auto', text }), el('div', { class: 'acts' }, copy,
      el('a', { href: `https://wa.me/?text=${encodeURIComponent(text)}`, target: '_blank', rel: 'noopener', text: t.whatsapp }), el('a', { href: `mailto:?subject=${encodeURIComponent(t.subject)}&body=${encodeURIComponent(text)}`, text: t.email }))];
  }

  // Writes to the team when the chat could not help. The last question is filled in.
  reachOut() {
    const { t } = this;
    this.log.querySelector('.reach')?.remove();
    const box = el('textarea', { rows: 3, maxlength: 1500, dir: 'auto', id: 'reach', required: true });
    box.value = this.asked ?? '';
    const email = el('input', { id: 'reach-email', type: 'email', autocomplete: 'email', maxlength: 254, required: true });
    const send = el('button', { class: 'go', type: 'submit', text: t.reachSend });
    const said = el('p', { class: 'fine', role: 'status' });
    const form = el('form', { class: 'it reach', novalidate: true, 'aria-label': t.reach, onsubmit: async (e) => {
      e.preventDefault();
      if (send.disabled) return;
      if (!box.value.trim()) { box.focus(); return; }
      if (!email.checkValidity()) { said.textContent = t.badEmail; email.focus(); send.scrollIntoView({ block: 'nearest' }); return; }
      send.disabled = true;
      said.textContent = t.sending;
      const res = await fetch(`${this.base}/v1/reach-out`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: box.value, email: email.value }), signal: AbortSignal.timeout(20000) }).catch(() => null);
      if (res?.ok) { form.replaceChildren(el('p', { class: 'ok', tabindex: '-1', text: this.team === 'demo' ? t.reachDemo : t.reachSent })); form.firstChild.focus(); return; }
      send.disabled = false;
      said.textContent = res?.status === 429 ? t.tooMany : res?.status === 400 ? t.badEmail : t.notSent;
    } }, el('label', { for: 'reach', text: t.needHelp }), el('div', { class: 'line' }, box), el('label', { for: 'reach-email', text: t.yourEmail }), el('div', { class: 'line' }, email), el('p', { class: 'fine', text: t.reachHint }), said, send);
    const last = this.log.lastElementChild;
    if (last?.matches('.room')) last.before(form); else this.log.append(form);
    form.scrollIntoView({ block: 'nearest' });
    (box.value ? email : box).focus({ preventScroll: true });
  }

  micLooks(on) {
    if (!this.mic) return;
    this.mic.classList.toggle('on', on);
    this.mic.setAttribute('aria-pressed', String(on));
    this.mic.title = on ? this.t.stopListening : this.t.speak;
    this.mic.setAttribute('aria-label', this.mic.title);
  }
  async listen() {
    if (this.voice.listening) { this.voice.done(); return; }
    if (this.busy) return;
    hush();
    const lang = this.spoken.value;
    await this.voice.prepare(lang);
    if (this.busy || this.voice.listening) return;
    try {
      this.voice.listen(lang, {
        onHeard: (words) => { this.input.value = words; this.fit(); },
        onEnd: (words, problem) => { this.micLooks(false); this.hint.textContent = problem ? this.t.ear[problem] : ''; if (words) this.ask(words, true); },
      });
    } catch { this.voice.drop(); this.hint.textContent = this.t.noVoice; return; }
    this.micLooks(true);
    this.hint.textContent = this.voice.private(lang) ? this.t.onDevice : this.t.online;
  }
}
if (!customElements.get('campaign-assistant')) customElements.define('campaign-assistant', CampaignAssistant);
