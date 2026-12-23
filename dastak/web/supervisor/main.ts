/**
 * The supervisor page. Every number comes from `/api/supervisor/*`; the page
 * holds nothing until the passcode is accepted, and keeps the passcode in
 * session storage only, so closing the tab signs out.
 */

import {
  buildingStyle,
  liveSummary,
  missedTooltip,
  pointBounds,
  pointLabel,
  pointStyle,
  revisitText,
  targetLabel,
  targetStatus,
  targetText,
  telHref,
  workerLabel,
  type DayAnswer,
  type Flag,
  type LiveAnswer,
  type LiveItem,
} from './view.js';

// The few Leaflet calls used here, loaded from the CDN by index.html.
interface LeafletLayer {
  addTo(map: LeafletMap): LeafletLayer;
  bindTooltip(text: string): LeafletLayer;
  clearLayers?(): void;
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

// ---------------------------------------------------------------------------
// Sign in
// ---------------------------------------------------------------------------

function showLogin(message = ''): void {
  stopLive();
  $('tabs').hidden = true;
  for (const id of ['live', 'day', 'coverage']) $(id).hidden = true;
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
  { tab: 'tab-day', panel: 'day' },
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
  if (panel === 'day' || panel === 'coverage') void loadDay();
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
// Live
// ---------------------------------------------------------------------------

let liveTimer: number | undefined;

function stopLive(): void {
  if (liveTimer !== undefined) window.clearTimeout(liveTimer);
  liveTimer = undefined;
}

function startLive(): void {
  stopLive();
  void refreshLive();
}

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

function liveCard(item: LiveItem): HTMLElement {
  const card = el('article', undefined, `card ${item.critical ? 'critical' : 'warning'}`);
  const head = el('div', undefined, 'card-head');
  head.append(
    el('strong', workerLabel(item.workerId)),
    el('span', item.time, 'meta'),
    el('span', `${item.kind === 'skip' ? 'Skip' : 'Visit'} ${item.shortId}`, 'meta'),
    el('span', item.critical ? 'Critical' : 'Check', `badge ${item.critical ? 'critical' : 'warning'}`),
  );
  const list = el('ul', undefined, 'flags');
  for (const flag of item.flags) list.append(flagItem(flag));

  const href = telHref(item.phone);
  let call: HTMLElement;
  if (href) {
    const link = el('a', 'Call worker', 'action');
    link.href = href;
    call = link;
  } else {
    const button = el('button', 'Call worker', 'action');
    button.type = 'button';
    button.disabled = true;
    button.title = 'No phone number for this worker in config';
    call = el('span');
    call.append(button, el('span', ' No phone number in config', 'meta'));
  }
  card.append(head, list, call);
  return card;
}

async function refreshLive(): Promise<void> {
  let wait = 30;
  try {
    const answer = await api<LiveAnswer>('/api/supervisor/live');
    wait = answer.refreshSeconds;
    $('live-summary').textContent = liveSummary(answer.items);
    $('live-list').replaceChildren(...answer.items.map(liveCard));
    $('live-updated').textContent = `Updated ${new Date().toLocaleTimeString()}`;
  } catch (err) {
    handle(err, $('live-updated'));
    if (err instanceof SignedOut) return;
  }
  if (!$('live').hidden) liveTimer = window.setTimeout(() => void refreshLive(), wait * 1000);
}

// ---------------------------------------------------------------------------
// End of day and map
// ---------------------------------------------------------------------------

let map: LeafletMap | null = null;
let overlay: (LeafletLayer & { addLayer(layer: LeafletLayer): void }) | null = null;

function renderDay(answer: DayAnswer): void {
  $('targets').replaceChildren(
    ...answer.targets.map((line) => {
      const row = el('tr');
      const status = targetStatus(line);
      const cell = el('td');
      if (status) cell.append(el('span', status, `badge ${line.met ? 'ok' : 'critical'}`));
      row.append(el('th', targetLabel(line.key)), el('td', String(line.value), 'num'), el('td', targetText(line)), cell);
      row.firstElementChild!.setAttribute('scope', 'row');
      return row;
    }),
  );
  const { counts } = answer;
  const extra = [`${counts['flags'] ?? 0} flags in all.`];
  if (counts['notFiled']) extra.push(`${counts['notFiled']} visit(s) analysed but never filed.`);
  $('day-extra').textContent = extra.join(' ');
  $<HTMLTextAreaElement>('revisit').value = revisitText(answer.day, answer.revisit);
  const doors = answer.revisit.items.length;
  const near = answer.revisit.missed.buildings.length + answer.revisit.missed.more;
  $('revisit-count').textContent =
    `${doors === 1 ? '1 door' : `${doors} doors`} and ${near === 1 ? '1 building' : `${near} buildings`} near the route.`;
  renderMap(answer);
}

function renderMap(answer: DayAnswer): void {
  const { map: data } = answer;
  $('map-summary').textContent =
    `${data.points.length} doors on ${answer.day} · ${data.missedBuildings} buildings with no door within ${data.radiusM} m`;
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
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);
  }
  if (overlay) map.removeLayer(overlay);
  overlay = L.layerGroup();
  overlay.addLayer(
    L.geoJSON(data.buildings, {
      style: (feature: { properties: { missed?: boolean } }) => buildingStyle(Boolean(feature.properties.missed)),
      onEachFeature: (feature: { properties: { missed?: boolean } }, layer: LeafletLayer) => {
        if (feature.properties.missed) layer.bindTooltip(missedTooltip(data.missedWording));
      },
    }),
  );
  for (const point of data.points) {
    overlay.addLayer(L.circleMarker([point.lat, point.lng], { ...pointStyle(point) }).bindTooltip(pointLabel(point)));
  }
  overlay.addTo(map);
  // Placed only while visible: a hidden map has no size to fit into.
  if (!$('coverage').hidden) window.setTimeout(() => placeMap(answer), 0);
}

/**
 * Open on the day's doors, with room around them, so the missed buildings
 * near the route are what the supervisor sees first. No doors: the
 * configured centre.
 */
function placeMap(answer: DayAnswer): void {
  if (!map) return;
  map.invalidateSize();
  const bounds = pointBounds(answer.map.points);
  if (bounds) map.fitBounds(bounds, { padding: [48, 48], maxZoom: 18 });
  else map.setView(answer.map.center, answer.map.zoom);
}

async function loadDay(): Promise<void> {
  const input = $<HTMLInputElement>('day-date');
  $('day-status').textContent = 'Loading…';
  try {
    // No date yet: the server picks today in the campaign's own time zone.
    const query = input.value ? `?date=${encodeURIComponent(input.value)}` : '';
    const answer = await api<DayAnswer>(`/api/supervisor/day${query}`);
    input.value = answer.day;
    renderDay(answer);
    $('day-status').textContent = '';
  } catch (err) {
    handle(err, $('day-status'));
  }
}

async function copyRevisit(): Promise<void> {
  const text = $<HTMLTextAreaElement>('revisit').value;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // No clipboard API (plain http): select the text so a long-press copies it.
    $<HTMLTextAreaElement>('revisit').select();
    document.execCommand('copy');
  }
  $('copy-status').textContent = 'Copied.';
  window.setTimeout(() => ($('copy-status').textContent = ''), 3000);
}

// ---------------------------------------------------------------------------

$<HTMLFormElement>('login').addEventListener('submit', (event) => void signIn(event));
$('day-reload').addEventListener('click', () => void loadDay());
$('day-date').addEventListener('change', () => void loadDay());
$('copy').addEventListener('click', () => void copyRevisit());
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
