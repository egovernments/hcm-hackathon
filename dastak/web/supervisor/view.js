/**
 * Pure helpers for the supervisor page: words, styles and links, with no DOM.
 * The wire types mirror `server/supervisor/report.ts`.
 */
const LABELS = {
    visits: 'Visits',
    households: 'New households',
    childrenDosed: 'Children dosed',
    referrals: 'Referrals',
    skips: 'Skips',
    flaggedVisits: 'Flagged visits',
};
export function targetLabel(key) {
    return LABELS[key] ?? key;
}
/** "at least 25", "at most 3", "between 2 and 5", or "no target". */
export function targetText(line) {
    if (line.min !== undefined && line.max !== undefined)
        return `between ${line.min} and ${line.max}`;
    if (line.min !== undefined)
        return `at least ${line.min}`;
    if (line.max !== undefined)
        return `at most ${line.max}`;
    return 'no target';
}
export function targetStatus(line) {
    if (line.met === null)
        return '';
    return line.met ? 'On target' : 'Off target';
}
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
    const critical = items.filter((i) => i.critical).length;
    const visits = items.length === 1 ? '1 flagged visit' : `${items.length} flagged visits`;
    return critical ? `${visits}, ${critical} critical` : visits;
}
/** The text the Copy button puts on the clipboard. */
export function revisitText(day, lines) {
    if (lines.length === 0)
        return `Revisit list for ${day}: nothing to revisit.`;
    return [`Revisit list for ${day}:`, ...lines.map((line) => `- ${line}`)].join('\n');
}
/** Visits green, skips blue; a flag adds a thick red (critical) or amber ring. */
export function pointStyle(point) {
    const ring = point.critical ? '#b91c1c' : point.flagged ? '#b45309' : '#1e293b';
    return {
        radius: point.flagged ? 9 : 7,
        color: ring,
        fillColor: point.kind === 'skip' ? '#2563eb' : '#15803d',
        fillOpacity: 0.9,
        weight: point.flagged ? 4 : 1.5,
    };
}
export function pointLabel(point) {
    const what = point.kind === 'skip' ? 'Skip' : 'Visit';
    const flag = point.critical ? ' (critical flag)' : point.flagged ? ' (flagged)' : '';
    return `${point.time} ${what} ${point.shortId}${flag}`;
}
export const MISSED_WORDS = 'Possibly missed: people may live here';
export function buildingStyle(missed) {
    return missed
        ? { color: '#c2410c', weight: 2, fillColor: '#fb923c', fillOpacity: 0.45, dashArray: '4 3' }
        : { color: '#64748b', weight: 1, fillColor: '#cbd5e1', fillOpacity: 0.35 };
}
