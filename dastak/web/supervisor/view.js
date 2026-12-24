/**
 * Pure helpers for the supervisor page: words, styles and links, with no DOM.
 * The wire types mirror `server/supervisor/report.ts`.
 */
/** A `tel:` link, or null when the number has nothing dialable in it. */
export function telHref(phone) {
    const digits = (phone ?? '').replace(/[^\d+]/g, '');
    return /\d{3,}/.test(digits) ? `tel:${digits}` : null;
}
/** "Worker w-12"; with no worker id, the configured label or a plain statement. */
export function workerLabel(workerId, unnamed = null) {
    return workerId ? `Worker ${workerId}` : unnamed || 'Worker not recorded';
}
export const LIVE = 'live';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "23 Dec". */
function shortDate(date) {
    const [, month, dayOfMonth] = date.split('-').map(Number);
    return `${dayOfMonth} ${MONTHS[month - 1]}`;
}
/** "Day 2 · 23 Dec". */
export function dayLabel({ day, date }) {
    return `Day ${day} · ${shortDate(date)}`;
}
/** What headings call the picked filter: "Live · 24 Dec", or the day button's words. */
export function choiceLabel(choice, date, days) {
    const day = days.find((d) => d.date === date);
    return choice !== LIVE && day ? dayLabel(day) : `Live · ${shortDate(date)}`;
}
/** The buttons of the day row: Live first, then each day of the cycle. */
export function dayOptions(days) {
    return [{ value: LIVE, label: 'Live' }, ...days.map((d) => ({ value: d.date, label: dayLabel(d) }))];
}
/** The query for a choice. Live sends no date: the server picks today in the campaign's zone. */
export function dayQuery(choice) {
    return choice === LIVE ? '' : `?date=${encodeURIComponent(choice)}`;
}
export function shownDoors(cards, shown) {
    return cards.filter((card) => shown[card.status]);
}
/** The headline over the live list. `hidden` counts the cards the filters hold back. */
export function liveSummary(items, when = 'today', hidden = 0) {
    const held = hidden ? ` (${hidden} hidden by filters)` : '';
    if (items.length === 0)
        return hidden ? `No cards shown${held}.` : `No flagged visits ${when}.`;
    const critical = items.filter((i) => i.status === 'critical').length;
    const visits = items.length === 1 ? '1 flagged visit' : `${items.length} flagged visits`;
    return (critical ? `${visits}, ${critical} critical` : visits) + held;
}
const BADGES = { critical: 'Critical', flagged: 'Check', clean: 'Passed' };
/** The colour a rule turns a visit, in words as well. */
export function ruleEffect(rule) {
    if (!rule.enabled)
        return 'Switched off';
    return rule.severity === 'critical' ? 'Critical (red)' : 'Flagged (orange)';
}
export function badgeText(status) {
    return BADGES[status];
}
const CHILD_STATUS = {
    delivered: 'dosed',
    refused: 'refused',
    absent: 'absent',
    referred: 'referred',
    not_due: 'no dose due',
};
/** "Child 1 of 2 (12-59 months): dosed". */
export function childText(child) {
    return `Child ${child.number} of ${child.of} (${child.age}): ${CHILD_STATUS[child.status] ?? child.status}`;
}
/**
 * The text the Copy button puts on the clipboard: each door with what
 * happened and what to do if it is not sorted today, ready to paste into a
 * message to the team.
 */
export function revisitText(label, list) {
    const { items, missed } = list;
    if (items.length === 0 && missed.buildings.length === 0)
        return `Revisit list for ${label}: nothing to revisit.`;
    const lines = [`Revisit list for ${label}:`];
    items.forEach((item, i) => {
        lines.push('', `${i + 1}. ${item.title}${item.place ? ` · ${item.place}` : ''}`);
        for (const point of item.points) {
            lines.push(`   What happened: ${point.words}`, `   If not sorted today: ${point.later}`);
        }
    });
    if (missed.buildings.length) {
        lines.push('', `Possibly missed buildings near the route, nearest first:`, `   What happened: ${missed.words}`, `   If not sorted today: ${missed.later}`, ...missed.buildings.map((b) => `   - Building ${b.id} · ${b.place}`));
        if (missed.more > 0)
            lines.push(`   …and ${missed.more} more: see the map.`);
    }
    return lines.join('\n');
}
/** "9 doors and 173 buildings near the route." */
export function revisitCount(list) {
    const doors = list.items.length;
    const near = list.missed.buildings.length + list.missed.more;
    return `${doors === 1 ? '1 door' : `${doors} doors`} and ${near === 1 ? '1 building' : `${near} buildings`} to go back to.`;
}
/** The hover text on a possibly missed building. */
export function missedTooltip(wording) {
    return `Possibly missed. ${wording.words} ${wording.why} If not sorted today: ${wording.later}`;
}
/** The headline over the map: the count is exactly the buildings shaded. */
export function mapSummary(answer, label, shown) {
    const located = answer.doors.filter((d) => d.lat !== null && d.lng !== null);
    const doors = shown ? shownDoors(located, shown).length : located.length;
    const hidden = located.length - doors;
    const { missedBuildings: missed, routeWithinM, radiusM } = answer.map;
    const buildings = missed === 1 ? '1 possibly missed building' : `${missed} possibly missed buildings`;
    return (`${doors === 1 ? '1 door' : `${doors} doors`} on ${label}` +
        (hidden ? ` (${hidden} hidden by filters)` : '') +
        ` · ${buildings}` +
        ` (no door within ${radiusM} m, but one within ${routeWithinM} m)`);
}
/**
 * South-west and north-east corners around the day's doors, so the map opens
 * on the route rather than a fixed centre. Null with no located doors.
 */
export function pointBounds(doors) {
    const located = doors.filter((d) => d.lat !== null && d.lng !== null);
    if (located.length === 0)
        return null;
    const lats = located.map((p) => p.lat);
    const lngs = located.map((p) => p.lng);
    return [
        [Math.min(...lats), Math.min(...lngs)],
        [Math.max(...lats), Math.max(...lngs)],
    ];
}
export const STATUS_COLOURS = {
    critical: '#b91c1c',
    flagged: '#ea580c',
    clean: '#15803d',
};
/** Red critical, orange flagged, green clean. A skip has a dashed ring. */
export function doorStyle(door) {
    return {
        radius: door.status === 'clean' ? 8 : 10,
        color: '#0f172a',
        fillColor: STATUS_COLOURS[door.status],
        fillOpacity: 0.95,
        weight: 2,
        ...(door.kind === 'skip' ? { dashArray: '3 3' } : {}),
    };
}
export function doorLabel(door) {
    const what = door.kind === 'skip' ? 'Skip' : 'Visit';
    const status = door.status === 'critical' ? 'critical' : door.status === 'flagged' ? 'flagged' : 'passed';
    return `${door.time} ${what} ${door.shortId}, ${status}. Tap for its card.`;
}
export function buildingStyle(missed) {
    return missed
        ? { color: '#c2410c', weight: 2, fillColor: '#fb923c', fillOpacity: 0.45, dashArray: '4 3' }
        : { color: '#94a3b8', weight: 1, fillColor: '#e2e8f0', fillOpacity: 0.3 };
}
// ---------------------------------------------------------------------------
// Doors at the same spot
// ---------------------------------------------------------------------------
const SEVERITY = { critical: 2, flagged: 1, clean: 0 };
/** Metres between two nearby points; flat-earth is plenty at this scale. */
function metresBetween(a, b) {
    const perDegree = 111_320;
    const east = (a.lng - b.lng) * perDegree * Math.cos((a.lat * Math.PI) / 180);
    return Math.hypot((a.lat - b.lat) * perDegree, east);
}
/**
 * Group doors within `withinM` of a group's first door, which is its worst
 * one and where the dot sits. Distance is from that door only, so a row of
 * houses cannot chain into one dot. Doors with no location are left out.
 */
export function groupDoors(doors, withinM) {
    const located = doors
        .filter((d) => d.lat !== null && d.lng !== null)
        .sort((a, b) => SEVERITY[b.status] - SEVERITY[a.status]);
    const groups = [];
    for (const door of located) {
        const near = groups.find((g) => metresBetween(g, door) <= withinM);
        if (near)
            near.doors.push(door);
        else
            groups.push({ lat: door.lat, lng: door.lng, status: door.status, doors: [door] });
    }
    return groups;
}
export function groupLabel(group) {
    const count = (status) => group.doors.filter((d) => d.status === status).length;
    const parts = [
        [count('critical'), 'critical'],
        [count('flagged'), 'flagged'],
        [count('clean'), 'passed'],
    ]
        .filter(([n]) => n)
        .map(([n, word]) => `${n} ${word}`);
    return `${group.doors.length} doors here: ${parts.join(', ')}. Tap to spread them out.`;
}
/**
 * Where each fanned-out door sits, in screen pixels from the spot: a circle
 * starting at the top, wide enough that neighbouring dots stay a finger apart.
 */
export function fanOffsets(count) {
    const radius = Math.max(44, (count * 34) / (2 * Math.PI));
    return Array.from({ length: count }, (_, i) => {
        const angle = (2 * Math.PI * i) / count - Math.PI / 2;
        return [Math.cos(angle) * radius, Math.sin(angle) * radius];
    });
}
