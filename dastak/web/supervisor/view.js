/**
 * Pure helpers for the supervisor page: words, styles and links, with no DOM.
 * The wire types mirror `server/supervisor/report.ts`.
 */
/** A `tel:` link, or null when the number has nothing dialable in it. */
export function telHref(phone) {
    const digits = (phone ?? '').replace(/[^\d+]/g, '');
    return /\d{3,}/.test(digits) ? `tel:${digits}` : null;
}
/** "Worker w-12", or a plain statement when the phone sent no worker id. */
export function workerLabel(workerId) {
    return workerId ? `Worker ${workerId}` : 'Worker not recorded';
}
/** The headline over the live list. */
export function liveSummary(items) {
    if (items.length === 0)
        return 'No flagged visits today.';
    const critical = items.filter((i) => i.status === 'critical').length;
    const visits = items.length === 1 ? '1 flagged visit' : `${items.length} flagged visits`;
    return critical ? `${visits}, ${critical} critical` : visits;
}
const BADGES = { critical: 'Critical', flagged: 'Check', clean: 'Passed' };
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
export function revisitText(day, list) {
    const { items, missed } = list;
    if (items.length === 0 && missed.buildings.length === 0)
        return `Revisit list for ${day}: nothing to revisit.`;
    const lines = [`Revisit list for ${day}:`];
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
export function mapSummary(answer) {
    const doors = answer.doors.filter((d) => d.lat !== null && d.lng !== null).length;
    const { missedBuildings: missed, routeWithinM, radiusM } = answer.map;
    const buildings = missed === 1 ? '1 possibly missed building' : `${missed} possibly missed buildings`;
    return (`${doors === 1 ? '1 door' : `${doors} doors`} on ${answer.day} · ${buildings}` +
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
