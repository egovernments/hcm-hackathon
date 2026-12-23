// What people do on the calendar's own website, from the events it already sends (its telemetry list, TELEMETRY_BACKEND_URL).
// Only a count per day is kept: no moment, no address, nothing that tells one person from another.
const VALUE = /^[\p{L}\p{N}][\p{L}\p{N}\p{M} _.,:()'’/-]{0,99}$/u;
// Which of an event's values are counted, and under what name. Anything else in an event is not read.
const KEPT = {
  page_view: {}, country_selected: { country_code: 'country' }, filter_applied: { filter_value: 'filter' }, campaign_viewed: { campaign_id: 'campaign' }, calendar_view_changed: { view: 'view' },
  calendar_file_downloaded: {}, calendar_link_opened: { provider: 'provider' }, subscription_created: {}, telemetry_consent: { outcome: 'consent' },
};
const MOST_AT_ONCE = 100;
// The address is open, so somebody could fill the disk. After this many different lines in a day only known ones are counted.
const MOST_LINES_A_DAY = 3000;

export function createWebsite(store, today) {
  store.run("CREATE TABLE IF NOT EXISTS usage_website (day TEXT NOT NULL, name TEXT NOT NULL, part TEXT NOT NULL DEFAULT '', value TEXT NOT NULL DEFAULT '', n INTEGER NOT NULL, PRIMARY KEY (day, name, part, value))");
  const count = (day, name, part, value) => store.run('INSERT INTO usage_website (day, name, part, value, n) VALUES (?,?,?,?,1) ON CONFLICT (day, name, part, value) DO UPDATE SET n = n + 1', day, name, part, value);
  const sum = (name, from, to) => store.get("SELECT coalesce(sum(n), 0) AS n FROM usage_website WHERE name = ? AND part = '' AND day BETWEEN ? AND ?", name, from, to).n;
  return {
    // How many were counted, or null when this is not a list of events.
    add(events) {
      if (!Array.isArray(events) || events.length > MOST_AT_ONCE) return null;
      const day = today();
      let counted = 0;
      store.transaction(() => {
        const full = store.get('SELECT count(*) AS n FROM usage_website WHERE day = ?', day).n >= MOST_LINES_A_DAY;
        for (const e of events) {
          if (!e || !Object.hasOwn(KEPT, e.name)) continue;
          count(day, e.name, '', '');
          counted += 1;
          for (const [field, part] of Object.entries(KEPT[e.name])) {
            // Several values can be chosen in one filter: "hcm,dhis2".
            const values = typeof e.params?.[field] === 'string' ? e.params[field].split(',').map((v) => v.trim()).filter((v) => VALUE.test(v)).slice(0, 10) : [];
            for (const v of new Set(values)) if (!full || store.get('SELECT 1 FROM usage_website WHERE day = ? AND name = ? AND part = ? AND value = ?', day, e.name, part, v)) count(day, e.name, part, v);
          }
        }
      });
      return counted;
    },
    ever: () => Boolean(store.get('SELECT 1 FROM usage_website LIMIT 1')),
    sum,
    top: (part, from, to, most = 8) => store.all('SELECT value AS name, sum(n) AS count FROM usage_website WHERE part = ? AND day BETWEEN ? AND ? GROUP BY value ORDER BY 2 DESC, 1 LIMIT ?', part, from, to, most),
    days: (name, from, to) => new Map(store.all("SELECT day, n FROM usage_website WHERE name = ? AND part = '' AND day BETWEEN ? AND ?", name, from, to).map((r) => [r.day, r.n])),
    forget: (before) => store.run('DELETE FROM usage_website WHERE day < ?', before),
  };
}
