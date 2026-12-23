/**
 * The supervisor page. Every number comes from `/api/supervisor/*`; the page
 * holds nothing until the passcode is accepted, and keeps the passcode in
 * session storage only, so closing the tab signs out.
 *
 * Two tabs: Live (flagged doors and the revisit list) and Map (every door,
 * red, orange or green). A Live card jumps to its door on the map; a door on
 * the map opens the same card.
 */

import {
  badgeText,
  buildingStyle,
  childText,
  doorLabel,
  doorStyle,
  liveSummary,
  mapSummary,
  missedTooltip,
  pointBounds,
  revisitCount,
  revisitText,
  telHref,
  workerLabel,
  type DoorCard,
  type Flag,
  type LiveAnswer,
  type MapAnswer,
} from './view.js';

// The few Leaflet calls used here, loaded from the CDN by index.html.
interface LeafletLayer {
  addTo(map: LeafletMap): LeafletLayer;
  bindTooltip(text: string): LeafletLayer;
  bindPopup(content: HTMLElement, options: Record<string, unknown>): LeafletLayer;
  openPopup(): LeafletLayer;
}
interface LeafletMap {
  setView(center: [number, number], zoom: number): LeafletMap;
  fitBounds(bounds: [[number, number], [number, number]], options: Record<string, unknown>): LeafletMap;
  invalidateSize(): void;
  removeLayer(layer: LeafletLayer): void;
}
declare const L: {
  map(element: HTMLElement): LeafletMap;
  tileLayer(url: string, options: Record<string, unknown>): LeafletLayer;
  circleMarker(at: [number, number], style: Record<string, unknown>): LeafletLayer;
  geoJSON(data: unknown, options: Record<string, unknown>): LeafletLayer;
  layerGroup(): LeafletLayer & { addLayer(layer: LeafletLayer): void };
};

const KEY = 'dastak-supervisor-passcode';
const HEADER = 'x-supervisor-passcode';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function passcode(): string {
  return sessionStorage.getItem(KEY) ?? '';
}

class SignedOut extends Error {}

async function api<T>(path: string): Promise<T> {
  const response = await fetch(path, { headers: { [HEADER]: passcode() }, cache: 'no-store' });
  if (response.status === 401) throw new SignedOut();
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return (response.status === 204 ? null : await response.json()) as T;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text?: string,
  className?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

async function copyText(text: string, field: HTMLTextAreaElement | HTMLInputElement | null, status: HTMLElement): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // No clipboard API (plain http): select the text so a long-press copies it.
    field?.select();
    document.execCommand('copy');
  }
  status.textContent = 'Copied.';
  window.setTimeout(() => (status.textContent = ''), 3000);
}

// ---------------------------------------------------------------------------
// Sign in
// ---------------------------------------------------------------------------

function showLogin(message = ''): void {
  stopLive();
  $('tabs').hidden = true;
  for (const id of ['live', 'coverage']) $(id).hidden = true;
  $('login').hidden = false;
  $('login-error').textContent = message;
  $<HTMLInputElement>('passcode').focus();
}

async function signIn(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  sessionStorage.setItem(KEY, $<HTMLInputElement>('passcode').value);
  try {
    await api('/api/supervisor/session');
  } catch (err) {
    sessionStorage.removeItem(KEY);
    return showLogin(err instanceof SignedOut ? 'Wrong passcode.' : 'Could not reach Dastak. Try again.');
  }
  $<HTMLInputElement>('passcode').value = '';
  $('login').hidden = true;
  $('tabs').hidden = false;
  select('live');
}

function handle(err: unknown, status: HTMLElement): void {
  if (err instanceof SignedOut) {
    sessionStorage.removeItem(KEY);
    showLogin('Signed out. Enter the passcode again.');
  } else {
    status.textContent = 'Could not load. Will try again.';
  }
}

// ---------------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------------

const TABS = [
  { tab: 'tab-live', panel: 'live' },
  { tab: 'tab-map', panel: 'coverage' },
] as const;

type Panel = (typeof TABS)[number]['panel'];

function select(panel: Panel): void {
  for (const t of TABS) {
    const on = t.panel === panel;
    $(t.tab).setAttribute('aria-selected', String(on));
    $(t.tab).tabIndex = on ? 0 : -1;
    $(t.panel).hidden = !on;
  }
  if (panel === 'live') startLive();
  else stopLive();
  if (panel === 'coverage') void loadMap();
}

function wireTabs(): void {
  TABS.forEach((t, i) => {
    $(t.tab).addEventListener('click', () => select(t.panel));
    $(t.tab).addEventListener('keydown', (event) => {
      const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
      if (!step) return;
      const next = TABS[(i + step + TABS.length) % TABS.length]!;
      $(next.tab).focus();
      select(next.panel);
    });
  });
}

// ---------------------------------------------------------------------------
// A door's card: the same on Live and in the map popup
// ---------------------------------------------------------------------------

/** What happened, why it matters and what to do now: enough for someone who never saw the system. */
function flagItem(flag: Flag): HTMLElement {
  const li = el('li', undefined, flag.severity);
  const why = el('p', undefined, 'why');
  why.append(el('span', 'Why it matters: ', 'part'), flag.why);
  const now = el('p', undefined, 'now');
  now.append(el('span', 'Do now: ', 'part'), flag.now);
  li.append(el('p', flag.words, 'what'), why, now);
  return li;
}

function householdLine(card: DoorCard): HTMLElement {
  const line = el('p', undefined, 'hcm');
  line.append(el('span', 'HCM household: ', 'part'));
  if (!card.hcmHouseholdId) {
    line.append(el('span', 'not recorded', 'meta'));
    return line;
  }
  const field = el('input');
  field.readOnly = true;
  field.value = card.hcmHouseholdId;
  field.size = Math.min(40, card.hcmHouseholdId.length + 1);
  field.setAttribute('aria-label', `HCM household id for ${card.kind} ${card.shortId}`);
  const status = el('span', '', 'meta');
  status.setAttribute('aria-live', 'polite');
  const copy = el('button', 'Copy', 'action secondary small');
  copy.type = 'button';
  copy.addEventListener('click', (event) => {
    event.stopPropagation();
    void copyText(card.hcmHouseholdId!, field, status);
  });
  line.append(field, copy, status);
  return line;
}

function doorCard(card: DoorCard, where: 'live' | 'map'): HTMLElement {
  const box = el('article', undefined, `card ${card.status}`);
  const head = el('div', undefined, 'card-head');
  head.append(
    el('strong', workerLabel(card.workerId)),
    el('span', card.time, 'meta'),
    el('span', `${card.kind === 'skip' ? 'Skip' : 'Visit'} ${card.shortId}`, 'meta'),
    el('span', badgeText(card.status), `badge ${card.status}`),
  );
  box.append(head, householdLine(card));

  if (card.children.length) {
    const kids = el('ul', undefined, 'children');
    for (const child of card.children) kids.append(el('li', childText(child)));
    box.append(kids);
  }

  if (card.flags.length) {
    const list = el('ul', undefined, 'flags');
    for (const flag of card.flags) list.append(flagItem(flag));
    box.append(list);
  } else if (card.passed.length) {
    box.append(el('p', 'Why it passed', 'passed-head'));
    const list = el('ul', undefined, 'passed');
    for (const line of card.passed) list.append(el('li', line));
    box.append(list);
  }

  const actions = el('div', undefined, 'card-actions');
  // No phone in config: no button at all, rather than one that cannot work.
  const href = telHref(card.phone);
  if (href) {
    const call = el('a', 'Call worker', 'action');
    call.href = href;
    call.addEventListener('click', (event) => event.stopPropagation());
    actions.append(call);
  }
  if (where === 'live') {
    const located = card.lat !== null && card.lng !== null;
    const show = el('button', located ? 'Show on map' : 'No location', 'action secondary');
    show.type = 'button';
    show.disabled = !located;
    show.addEventListener('click', (event) => {
      event.stopPropagation();
      showOnMap(card.visitId);
    });
    actions.append(show);
    if (located) {
      // The whole card is a target too, for a quick tap; the button is the keyboard way in.
      box.classList.add('tappable');
      box.addEventListener('click', (event) => {
        if ((event.target as HTMLElement).closest('a, button, input')) return;
        showOnMap(card.visitId);
      });
    }
  }
  if (actions.childElementCount) box.append(actions);
  return box;
}

// ---------------------------------------------------------------------------
// Live
// ---------------------------------------------------------------------------

let liveTimer: number | undefined;
let liveDay = '';

function stopLive(): void {
  if (liveTimer !== undefined) window.clearTimeout(liveTimer);
  liveTimer = undefined;
}

function startLive(): void {
  stopLive();
  void refreshLive();
}

async function refreshLive(): Promise<void> {
  let wait = 30;
  try {
    const answer = await api<LiveAnswer>('/api/supervisor/live');
    wait = answer.refreshSeconds;
    liveDay = answer.day;
    $('live-summary').textContent = liveSummary(answer.items);
    $('live-list').replaceChildren(...answer.items.map((card) => doorCard(card, 'live')));
    $<HTMLTextAreaElement>('revisit').value = revisitText(answer.day, answer.revisit);
    $('revisit-count').textContent = revisitCount(answer.revisit);
    $('live-updated').textContent = `Updated ${new Date().toLocaleTimeString()}`;
  } catch (err) {
    handle(err, $('live-updated'));
    if (err instanceof SignedOut) return;
  }
  if (!$('live').hidden) liveTimer = window.setTimeout(() => void refreshLive(), wait * 1000);
}

// ---------------------------------------------------------------------------
// Map
// ---------------------------------------------------------------------------

let map: LeafletMap | null = null;
let overlay: (LeafletLayer & { addLayer(layer: LeafletLayer): void }) | null = null;
const markers = new Map<string, { layer: LeafletLayer; at: [number, number] }>();
/** A door a Live card asked to see: opened once the map has drawn. */
let focusVisit: string | null = null;

function showOnMap(visitId: string): void {
  focusVisit = visitId;
  // Live is always today: show today's map, whatever day was picked before.
  $<HTMLInputElement>('day-date').value = liveDay;
  select('coverage');
}

function renderMap(answer: MapAnswer): void {
  const { map: data } = answer;
  $('map-summary').textContent = mapSummary(answer);
  $('map-source').textContent =
    data.buildingsSource === 'overpass'
      ? 'Buildings: OpenStreetMap, live'
      : data.buildingsSource === 'cached file'
        ? 'Buildings: OpenStreetMap, cached copy'
        : 'Buildings unavailable';
  if (typeof L === 'undefined') {
    $('map-source').textContent += ' · map library did not load';
    return;
  }
  if (!map) {
    map = L.map($('map')).setView(data.center, data.zoom);
    // Tiles from config (CARTO light): OpenStreetMap's own servers refuse this
    // app. referrerPolicy needs Leaflet 1.9+; the page must not be no-referrer.
    const { url, subdomains, maxZoom, attribution, referrerPolicy } = data.tiles;
    L.tileLayer(url, { subdomains, maxZoom, attribution, referrerPolicy }).addTo(map);
  }
  if (overlay) map.removeLayer(overlay);
  overlay = L.layerGroup();
  const tooltip = missedTooltip(data.missedWording);
  overlay.addLayer(
    L.geoJSON(data.buildings, {
      style: (feature: { properties: { missed?: boolean } }) => buildingStyle(Boolean(feature.properties.missed)),
      onEachFeature: (feature: { properties: { missed?: boolean } }, layer: LeafletLayer) => {
        if (feature.properties.missed) layer.bindTooltip(tooltip);
      },
    }),
  );
  markers.clear();
  // Green first, red last, so a problem is drawn on top of a clean door next to it.
  const order = { clean: 0, flagged: 1, critical: 2 };
  const doors = answer.doors
    .filter((d) => d.lat !== null && d.lng !== null)
    .sort((a, b) => order[a.status] - order[b.status]);
  for (const door of doors) {
    const at: [number, number] = [door.lat!, door.lng!];
    const layer = L.circleMarker(at, { ...doorStyle(door) })
      .bindTooltip(doorLabel(door))
      .bindPopup(doorCard(door, 'map'), { maxWidth: 380, minWidth: 260 });
    overlay.addLayer(layer);
    markers.set(door.visitId, { layer, at });
  }
  overlay.addTo(map);
  // Placed only while visible: a hidden map has no size to fit into.
  if (!$('coverage').hidden) window.setTimeout(() => placeMap(answer), 0);
}

/**
 * Open on the door a Live card asked for, or else on all the day's doors with
 * room around them, so missed buildings near the route are what the
 * supervisor sees first. No doors: the configured centre.
 */
function placeMap(answer: MapAnswer): void {
  if (!map) return;
  map.invalidateSize();
  const focus = focusVisit ? markers.get(focusVisit) : undefined;
  focusVisit = null;
  if (focus) {
    map.setView(focus.at, 19);
    focus.layer.openPopup();
    return;
  }
  const bounds = pointBounds(answer.doors);
  if (bounds) map.fitBounds(bounds, { padding: [48, 48], maxZoom: 18 });
  else map.setView(answer.map.center, answer.map.zoom);
}

async function loadMap(): Promise<void> {
  const input = $<HTMLInputElement>('day-date');
  $('day-status').textContent = 'Loading…';
  try {
    // No date yet: the server picks today in the campaign's own time zone.
    const query = input.value ? `?date=${encodeURIComponent(input.value)}` : '';
    const answer = await api<MapAnswer>(`/api/supervisor/day${query}`);
    input.value = answer.day;
    renderMap(answer);
    $('day-status').textContent = '';
  } catch (err) {
    handle(err, $('day-status'));
  }
}

// ---------------------------------------------------------------------------

$<HTMLFormElement>('login').addEventListener('submit', (event) => void signIn(event));
$('day-reload').addEventListener('click', () => void loadMap());
$('day-date').addEventListener('change', () => void loadMap());
$('copy').addEventListener('click', () => {
  const field = $<HTMLTextAreaElement>('revisit');
  void copyText(field.value, field, $('copy-status'));
});
wireTabs();

if (passcode()) {
  void api('/api/supervisor/session').then(
    () => {
      $('tabs').hidden = false;
      select('live');
    },
    () => showLogin(),
  );
} else {
  showLogin();
}
