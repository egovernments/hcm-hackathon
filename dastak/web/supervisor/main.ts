/**
 * The supervisor page. Every number comes from `/api/supervisor/*`; the page
 * holds nothing until the passcode is accepted, and keeps the passcode in
 * session storage only, so closing the tab signs out.
 *
 * Two tabs: Live (flagged doors and the revisit list) and Map (every door,
 * red, orange or green). A Live card jumps to its door on the map; a door on
 * the map opens the same card. The day row and the colour filters above the
 * tabs' content apply to both. Doors at one spot share a dot that fans out.
 */

import {
  badgeText,
  buildingStyle,
  childText,
  choiceLabel,
  dayLabel,
  dayOptions,
  dayQuery,
  doorLabel,
  doorStyle,
  fanOffsets,
  groupDoors,
  groupLabel,
  LIVE,
  liveSummary,
  mapSummary,
  missedTooltip,
  pointBounds,
  revisitCount,
  revisitText,
  ruleEffect,
  shownDoors,
  telHref,
  workerLabel,
  type CampaignDay,
  type DayChoice,
  type DoorCard,
  type DoorGroup,
  type DoorStatus,
  type Flag,
  type LiveAnswer,
  type MapAnswer,
  type RuleInfo,
  type Shown,
} from './view.js';

// The few Leaflet calls used here, loaded from the CDN by index.html.
interface LeafletLayer {
  addTo(map: LeafletMap): LeafletLayer;
  bindTooltip(text: string): LeafletLayer;
  bindPopup(content: HTMLElement, options: Record<string, unknown>): LeafletLayer;
  openPopup(): LeafletLayer;
  on(event: string, handler: (event?: { originalEvent?: KeyboardEvent }) => void): LeafletLayer;
}
type LeafletGroup = LeafletLayer & { addLayer(layer: LeafletLayer): void };
interface LeafletMap {
  setView(center: [number, number], zoom: number, options?: Record<string, unknown>): LeafletMap;
  fitBounds(bounds: [[number, number], [number, number]], options: Record<string, unknown>): LeafletMap;
  invalidateSize(): void;
  removeLayer(layer: LeafletLayer): void;
  on(event: string, handler: () => void): void;
  createPane(name: string): HTMLElement;
  latLngToLayerPoint(at: [number, number]): { x: number; y: number };
  layerPointToLatLng(point: [number, number]): { lat: number; lng: number };
}
declare const L: {
  map(element: HTMLElement): LeafletMap;
  tileLayer(url: string, options: Record<string, unknown>): LeafletLayer;
  circleMarker(at: [number, number], style: Record<string, unknown>): LeafletLayer;
  geoJSON(data: unknown, options: Record<string, unknown>): LeafletLayer;
  layerGroup(): LeafletGroup;
  marker(at: [number, number], options: Record<string, unknown>): LeafletLayer;
  divIcon(options: Record<string, unknown>): unknown;
  polyline(at: Array<[number, number]>, style: Record<string, unknown>): LeafletLayer;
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
  $('filters').hidden = true;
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
  open();
}

/** Signed in: show the tabs and filters, starting on Live. */
function open(): void {
  $('tabs').hidden = false;
  $('filters').hidden = false;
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
    el('strong', workerLabel(card.workerId, card.unnamedWorker)),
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
// The day row and the colour filters: one state for both tabs
// ---------------------------------------------------------------------------

let choice: DayChoice = LIVE;
const shown: Shown = { critical: true, flagged: true, clean: true };
let days: CampaignDay[] = [];

/** "today", or "on Day 2 · 23 Dec". */
function when(): string {
  const day = days.find((d) => d.date === choice);
  return day ? `on ${dayLabel(day)}` : 'today';
}

function renderDays(next: CampaignDay[]): void {
  // Rebuilt only when the cycle changes, so a refresh never takes focus away.
  if ($('days').childElementCount && JSON.stringify(next) === JSON.stringify(days)) return;
  days = next;
  $('days').replaceChildren(
    ...dayOptions(days).map(({ value, label }) => {
      const button = el('button', label, 'chip');
      button.type = 'button';
      button.dataset['day'] = value;
      button.setAttribute('aria-pressed', String(value === choice));
      button.addEventListener('click', () => pickDay(value));
      return button;
    }),
  );
}

function pickDay(value: DayChoice): void {
  choice = value;
  $('days')
    .querySelectorAll('button')
    .forEach((button) => button.setAttribute('aria-pressed', String(button.dataset['day'] === value)));
  clearDay();
  if ($('coverage').hidden) startLive();
  else void loadMap();
}

/** Take the old day off the screen, so it is never read as the new one. */
function clearDay(): void {
  stopLive();
  liveAnswer = null;
  mapAnswer = null;
  liveSeq++;
  mapSeq++;
  $('live-summary').textContent = 'Loading…';
  $('live-updated').textContent = '';
  $('live-list').replaceChildren();
  $<HTMLTextAreaElement>('revisit').value = '';
  $('revisit-count').textContent = '';
  $('map-summary').textContent = 'Coverage';
  if (map) {
    for (const layer of [buildingLayer, doorLayer]) if (layer) map.removeLayer(layer);
    closeFan();
  }
}

function wireFilters(): void {
  $('toggles').querySelectorAll('button').forEach((button) => {
    button.addEventListener('click', () => {
      const status = button.dataset['status'] as DoorStatus;
      shown[status] = !shown[status];
      button.setAttribute('aria-pressed', String(shown[status]));
      renderCards();
      if (mapAnswer) {
        $('map-summary').textContent = mapSummary(mapAnswer, choiceLabel(choice, mapAnswer.day, days), shown);
        drawDoors();
      }
    });
  });
}

// ---------------------------------------------------------------------------
// Live
// ---------------------------------------------------------------------------

let liveTimer: number | undefined;
let liveAnswer: LiveAnswer | null = null;
/** Only the newest request may draw: an older day's answer can arrive late. */
let liveSeq = 0;

function stopLive(): void {
  if (liveTimer !== undefined) window.clearTimeout(liveTimer);
  liveTimer = undefined;
}

function startLive(): void {
  stopLive();
  void refreshLive();
}

let shownRules = '';

/** Rebuilt only when a rule changes, so a refresh leaves the panel as it was. */
function renderRules(rules: RuleInfo[]): void {
  const next = JSON.stringify(rules);
  if (next === shownRules) return;
  shownRules = next;
  $('rules-count').textContent = `Rules (${rules.length})`;
  $('rules-list').replaceChildren(
    ...rules.map((rule) => {
      const status: DoorStatus = !rule.enabled ? 'clean' : rule.severity === 'critical' ? 'critical' : 'flagged';
      const item = el('li', undefined, `rule ${rule.enabled ? status : 'off'}`);
      item.append(
        el('strong', rule.name),
        el('span', ruleEffect(rule), `badge ${status}`),
        el('p', rule.trigger),
        el('p', `Source: ${rule.source}`, 'meta'),
      );
      return item;
    }),
  );
}

/** Open beside the list on a wide screen, closed above it on a phone. */
function wireRules(): void {
  const wide = window.matchMedia('(min-width: 44rem)');
  const fit = () => ($<HTMLDetailsElement>('rules').open = wide.matches);
  wide.addEventListener('change', fit);
  fit();
}

function renderCards(): void {
  if (!liveAnswer) return;
  const items = shownDoors(liveAnswer.items, shown);
  $('live-summary').textContent = liveSummary(items, when(), liveAnswer.items.length - items.length);
  $('live-list').replaceChildren(...items.map((card) => doorCard(card, 'live')));
}

async function refreshLive(): Promise<void> {
  const seq = ++liveSeq;
  let wait = 30;
  try {
    const answer = await api<LiveAnswer>(`/api/supervisor/live${dayQuery(choice)}`);
    if (seq !== liveSeq) return;
    wait = answer.refreshSeconds;
    liveAnswer = answer;
    renderDays(answer.days);
    renderRules(answer.rules);
    renderCards();
    $<HTMLTextAreaElement>('revisit').value = revisitText(choiceLabel(choice, answer.day, answer.days), answer.revisit);
    $('revisit-count').textContent = revisitCount(answer.revisit);
    $('live-updated').textContent = `Updated ${new Date().toLocaleTimeString()}`;
  } catch (err) {
    if (seq !== liveSeq) return;
    handle(err, $('live-updated'));
    if (err instanceof SignedOut) return;
  }
  // Only Live refreshes on its own; a picked day is read once.
  if (choice === LIVE && !$('live').hidden) {
    stopLive();
    liveTimer = window.setTimeout(() => void refreshLive(), wait * 1000);
  }
}

// ---------------------------------------------------------------------------
// Map
// ---------------------------------------------------------------------------

let map: LeafletMap | null = null;
let buildingLayer: LeafletGroup | null = null;
let doorLayer: LeafletGroup | null = null;
/** The one group spread out at the moment. */
let fan: { group: DoorGroup; layer: LeafletGroup } | null = null;
let mapAnswer: MapAnswer | null = null;
let mapSeq = 0;
/** For each door drawn: where it is, and how to open its card. */
const markers = new Map<string, { at: [number, number]; open: () => void }>();
/** A door a Live card asked to see: opened once the map has drawn. */
let focusVisit: string | null = null;

/** The map shows the same day as the Live list, so the door is there. */
function showOnMap(visitId: string): void {
  focusVisit = visitId;
  select('coverage');
}

/** A door's dot, with its hover text and its card. */
function doorDot(door: DoorCard, at: [number, number], extra: Record<string, unknown> = {}): LeafletLayer {
  // Sized to the map, so on a phone the whole card is on screen and scrolls.
  const { clientWidth, clientHeight } = $('map');
  const width = Math.min(380, clientWidth - 110);
  return L.circleMarker(at, { ...doorStyle(door), ...extra })
    .bindTooltip(doorLabel(door))
    .bindPopup(doorCard(door, 'map'), {
      maxWidth: width,
      minWidth: Math.min(260, width),
      maxHeight: clientHeight - 130,
      // Clear of the zoom buttons.
      autoPanPaddingTopLeft: [54, 10],
    });
}

function closeFan(): void {
  if (fan) map?.removeLayer(fan.layer);
  fan = null;
}

/** Spread a group's doors in a circle around its spot, each on a line back to it. */
function openFan(group: DoorGroup): Map<string, LeafletLayer> {
  const dots = new Map<string, LeafletLayer>();
  closeFan();
  if (!map) return dots;
  const layer = L.layerGroup();
  const centre = map.latLngToLayerPoint([group.lat, group.lng]);
  fanOffsets(group.doors.length).forEach(([dx, dy], i) => {
    const door = group.doors[i]!;
    const to = map!.layerPointToLatLng([centre.x + dx, centre.y + dy]);
    const at: [number, number] = [to.lat, to.lng];
    layer.addLayer(
      L.polyline([[group.lat, group.lng], at], { color: '#0f172a', weight: 2, interactive: false }),
    );
    // Its own pane, above the grouped dots; a tap on it must not reach the map and close the fan.
    const dot = doorDot(door, at, { pane: 'fan', bubblingMouseEvents: false });
    layer.addLayer(dot);
    dots.set(door.visitId, dot);
  });
  layer.addTo(map);
  fan = { group, layer };
  return dots;
}

function groupDot(group: DoorGroup): LeafletLayer {
  const skipsOnly = group.doors.every((d) => d.kind === 'skip');
  const dot = L.marker([group.lat, group.lng], {
    icon: L.divIcon({
      className: `group-dot ${group.status}${skipsOnly ? ' skip' : ''}`,
      html: `<span>${group.doors.length}</span>`,
      iconSize: [34, 34],
    }),
    title: groupLabel(group),
  });
  const toggle = () => {
    if (fan?.group === group) closeFan();
    else openFan(group);
  };
  dot.on('click', toggle);
  // Leaflet reports Enter on a focused marker as a key press, not a click.
  dot.on('keypress', (event) => {
    if (event?.originalEvent?.key === 'Enter') toggle();
  });
  return dot;
}

/** The dots for the doors the filters let through; buildings and the view stay put. */
function drawDoors(): void {
  if (!map || !mapAnswer) return;
  closeFan();
  if (doorLayer) map.removeLayer(doorLayer);
  doorLayer = L.layerGroup();
  markers.clear();
  const groups = groupDoors(shownDoors(mapAnswer.doors, shown), mapAnswer.map.groupWithinM);
  // Green first, red last, so a problem is drawn on top of a clean door next to it.
  for (const group of groups.reverse()) {
    const at: [number, number] = [group.lat, group.lng];
    if (group.doors.length === 1) {
      const door = group.doors[0]!;
      const dot = doorDot(door, at);
      doorLayer.addLayer(dot);
      markers.set(door.visitId, { at, open: () => dot.openPopup() });
      continue;
    }
    doorLayer.addLayer(groupDot(group));
    for (const door of group.doors) {
      markers.set(door.visitId, { at, open: () => openFan(group).get(door.visitId)?.openPopup() });
    }
  }
  doorLayer.addTo(map);
}

function renderMap(answer: MapAnswer): void {
  const { map: data } = answer;
  mapAnswer = answer;
  $('map-summary').textContent = mapSummary(answer, choiceLabel(choice, answer.day, days), shown);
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
    map.createPane('fan').style.zIndex = '620';
    // A fan is laid out in screen pixels, so it is stale after a zoom.
    map.on('click', closeFan);
    map.on('zoomstart', closeFan);
    // Tiles from config. OpenStreetMap refuses tile requests with no referrer,
    // so send one (referrerPolicy needs Leaflet 1.9+); the page must not be
    // no-referrer either.
    const { url, maxZoom, attribution, referrerPolicy } = data.tiles;
    L.tileLayer(url, { maxZoom, attribution, referrerPolicy }).addTo(map);
  }
  if (buildingLayer) map.removeLayer(buildingLayer);
  buildingLayer = L.layerGroup();
  const tooltip = missedTooltip(data.missedWording);
  buildingLayer.addLayer(
    L.geoJSON(data.buildings, {
      style: (feature: { properties: { missed?: boolean } }) => buildingStyle(Boolean(feature.properties.missed)),
      onEachFeature: (feature: { properties: { missed?: boolean } }, layer: LeafletLayer) => {
        if (feature.properties.missed) layer.bindTooltip(tooltip);
      },
    }),
  );
  buildingLayer.addTo(map);
  drawDoors();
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
    // No animation: a zoom still running would close the fan just opened.
    // On a phone the map starts below the day row: bring it on screen first.
    $('map').scrollIntoView({ block: 'nearest' });
    map.setView(focus.at, 19, { animate: false });
    focus.open();
    return;
  }
  const bounds = pointBounds(answer.doors);
  if (bounds) map.fitBounds(bounds, { padding: [48, 48], maxZoom: 18 });
  else map.setView(answer.map.center, answer.map.zoom);
}

async function loadMap(): Promise<void> {
  const seq = ++mapSeq;
  $('day-status').textContent = 'Loading…';
  try {
    const answer = await api<MapAnswer>(`/api/supervisor/day${dayQuery(choice)}`);
    if (seq !== mapSeq) return;
    renderMap(answer);
    $('day-status').textContent = '';
  } catch (err) {
    if (seq === mapSeq) handle(err, $('day-status'));
  }
}

// ---------------------------------------------------------------------------

$<HTMLFormElement>('login').addEventListener('submit', (event) => void signIn(event));
$('day-reload').addEventListener('click', () => void loadMap());
$('copy').addEventListener('click', () => {
  const field = $<HTMLTextAreaElement>('revisit');
  void copyText(field.value, field, $('copy-status'));
});
wireTabs();
wireFilters();
wireRules();

if (passcode()) {
  void api('/api/supervisor/session').then(
    () => open(),
    () => showLogin(),
  );
} else {
  showLogin();
}
