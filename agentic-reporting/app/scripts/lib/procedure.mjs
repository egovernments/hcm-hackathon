// The procedure checks (SOP anomalies): how fast, where and when each distributor's records were captured on the phone.
// Pure functions over plain rows, so a hand-built case can be checked. No sync time is used anywhere.
// A result is a reason to ask, never proof that a person did something wrong.
export const LEVELS = ["Nothing to check", "Note only", "Worth checking", "Not possible live"];

/** Metres between two points. Exact enough at this scale: the error of a flat map over 20 m is far below a millimetre. */
export function metres(aLat, aLon, bLat, bLon) {
  const x = (bLon - aLon) * 111194.93 * Math.cos(((aLat + bLat) / 2) * (Math.PI / 180)), y = (bLat - aLat) * 111194.93;
  return Math.hypot(x, y);
}
const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const clock = (t, offset, withDay) => new Date(t + offset * 3600e3).toISOString().slice(withDay ? 0 : 11, 19).replace("T", " ");
const pct = (a, b) => `${Math.round((100 * a) / b)}%`;
const groupBy = (rows, f) => { const m = new Map(); for (const r of rows) { const k = f(r); m.has(k) ? m.get(k).push(r) : m.set(k, [r]); } return m; };

/** Largest number of records in any window, the start of each separate window that reaches `check`, and each record's own busiest window. */
export function speed(rows, windowMs, check) {
  const t = rows.map((r) => r.t), busiest = new Array(rows.length).fill(1), events = []; let max = 0, from = -Infinity;
  for (let i = 0, j = 0; i < t.length; i++) {
    if (j < i) j = i;
    while (j < t.length && t[j] - t[i] < windowMs) j++;
    const n = j - i; max = Math.max(max, n);
    for (let k = i; k < j; k++) if (n > busiest[k]) busiest[k] = n;
    if (n >= check && t[i] >= from) { events.push({ t: t[i], n }); from = t[i] + windowMs; }
  }
  return { max, events, busiest };
}

/** rows: { id, distributor, cycleid, campaignid, dayid, t, lat, lon, accuracy, household }. Duplicated records should be left out. */
export function analyse(rows, { limits: L, radii, hours }) {
  const flagR = radii.find((r) => r.used_for_flags).metres, R = radii.map((r) => r.metres), big = Math.max(...R), H = new Map(hours.map((h) => [h.campaignid, h]));
  const windowMs = L.fast_window_seconds * 1000, occasions = new Map(), records = new Map(), workers = [], days = [], findings = [];
  const located = (r) => r.lat !== null && r.lon !== null;
  const hourOf = (r) => { const h = H.get(r.campaignid); return (((r.t + h.utc_offset_hours * 3600e3) % 86400e3) + 86400e3) % 86400e3 / 3600e3; };
  const outside = (r) => { const h = H.get(r.campaignid), x = hourOf(r); return x < h.starts_at ? "Before working hours" : x >= h.ends_at ? "After working hours" : null; };
  for (const r of rows) records.set(r.id, { id: r.id, capture_hours: outside(r) ?? "In working hours", has_location: located(r) });

  // How many other records lie within each radius, whoever made them: same cycle, through a grid of cells as wide as the largest radius
  for (const group of groupBy(rows.filter(located), (r) => r.cycleid).values()) {
    const cell = (v) => Math.floor((v * 111194.93) / big), grid = groupBy(group, (r) => `${cell(r.lat)},${cell(r.lon * Math.cos((Math.round(r.lat) * Math.PI) / 180))}`);
    for (const r of group) {
      const n = R.map(() => 0), y = cell(r.lat), x = cell(r.lon * Math.cos((Math.round(r.lat) * Math.PI) / 180));
      for (let dy = -1; dy <= 1; dy++) for (let dx = -2; dx <= 2; dx++) for (const o of grid.get(`${y + dy},${x + dx}`) ?? []) if (o !== r) { const d = metres(r.lat, r.lon, o.lat, o.lon); R.forEach((m, i) => { if (d <= m) n[i]++; }); }
      R.forEach((m, i) => { records.get(r.id)[`near_${m}_anyone`] = n[i]; });
    }
  }

  const summarise = (mine, perDay) => {
    mine.sort((a, b) => a.t - b.t);
    const off = H.get(mine[0].campaignid).utc_offset_hours, s = speed(mine, windowMs, L.fast_check), at = mine.filter(located), out = mine.filter(outside).length;
    const best = Object.fromEntries(R.map((m) => [m, { n: at.length ? 1 : 0, r: at[0] ?? null }])); let shortN = 0, shortHomes = 0;
    mine.forEach((r, i) => { const x = records.get(r.id); if (!perDay) x.busiest_minute = s.busiest[i]; });
    for (const r of at) {
      const near = at.map((o) => (o === r ? 0 : metres(r.lat, r.lon, o.lat, o.lon)));
      for (const m of R) {
        const n = near.filter((d) => d <= m).length;                                       // the record itself counts as one point
        records.get(r.id)[`near_${m}${perDay ? "_day" : ""}`] = n - 1;
        if (n > best[m].n) best[m] = { n, r };
      }
      const soon = at.filter((o, i) => near[i] <= flagR && o.t >= r.t && o.t - r.t < L.spot_minutes * 60e3), homes = new Set(soon.map((o) => o.household)).size;
      if (homes > 1 && soon.length > shortN) { shortN = soon.length; shortHomes = homes; }
    }
    const spot = best[flagR].r, there = spot ? at.filter((o) => metres(spot.lat, spot.lon, o.lat, o.lon) <= flagR) : [];
    const homes = new Set(there.map((o) => o.household)).size, spotDays = new Set(there.map((o) => o.dayid)).size, share = at.length ? best[flagR].n / at.length : null;
    const accuracy = median(at.filter((r) => r.accuracy !== null).map((r) => r.accuracy)), none = mine.length - at.length, enough = mine.length >= L.min_records;
    const found = [], add = (check, level, reason) => found.push({ check, level, reason });
    // Exactly fast_check records in a window can happen by chance, so it counts only when it happened often enough in the round. More than that always counts.
    // A day is judged by its whole round. fast_times keeps the count either way.
    const round = `${mine[0].distributor}/${mine[0].cycleid}`; if (!perDay) occasions.set(round, s.events.length);
    const fast = s.max >= L.fast_impossible || (s.max >= L.fast_check && occasions.get(round) >= L.fast_check_times), crowded = at.length >= L.min_records && share >= L.spot_share && homes > 1;
    if (s.max >= L.fast_impossible) add("Too fast", 3, `${s.max} records within ${L.fast_window_seconds} seconds, on ${s.events.length} occasion${s.events.length > 1 ? "s" : ""} with ${L.fast_check} or more: not possible live, so they may have been typed in later`);
    else if (fast) add("Too fast", 2, `${s.max} records within ${L.fast_window_seconds} seconds, on ${occasions.get(round)} occasions in the round`);
    if (crowded) {
      const what = `${best[flagR].n} of ${at.length} located records within ${flagR} m of one spot, from ${homes} households`;
      if (fast) add("Same place", s.max >= L.fast_impossible ? 3 : 2, `${what}, and entered fast: place and speed agree`);
      else if (!perDay && spotDays >= L.common_point_days) add("Possible shared handover point", 2, `${what}, on ${spotDays} different days: people may have been called to one place`);
      else add("Same place", 1, `${what}, at a normal pace: a camp or a compound is a likely reason`);
    } else if (shortN > L.spot_over) add("Same place", 1, `${shortN} records from ${shortHomes} households at one spot within ${L.spot_minutes} minutes${fast ? "" : ", at a normal pace"}: a camp or a compound is a likely reason`);
    if (enough && none / mine.length >= L.no_location_share) add("No location", 2, `${none} of ${mine.length} records (${pct(none, mine.length)}) have no location: GPS off, or no signal`);
    if (enough && out / mine.length >= L.outside_hours_share) add("Outside working hours", 2, `${out} of ${mine.length} records (${pct(out, mine.length)}) captured outside working hours`);
    if (enough && out / mine.length >= L.outside_hours_share && s.max >= L.fast_impossible) add("Entered in a batch", 3, `Records captured outside working hours and up to ${s.max} in a minute: they look copied from paper`);
    // The four reasons to have a look. A round or a day can have more than one.
    const strong = (check) => found.some((f) => f.check === check && f.level >= 2);
    const level = found.reduce((a, f) => Math.max(a, f.level), 0);
    const row = { distributor: mine[0].distributor, cycleid: mine[0].cycleid, dayid: perDay ? mine[0].dayid : null, records: mine.length, max_in_minute: s.max, fast_times: s.events.length, fast_at: s.events.map((e) => clock(e.t, off, !perDay)).join(", ") || null,
      with_location: at.length, ...Object.fromEntries(R.flatMap((m) => [[`max_points_${m}`, best[m].n], [`share_points_${m}`, at.length ? best[m].n / at.length : null]])),
      spot_households: homes, spot_days: spotDays, no_location: none, outside_hours: out, accuracy, accuracy_ok: accuracy === null ? "Not known" : accuracy <= flagR ? `Good enough for ${flagR} m` : `Worse than ${flagR} m: treat the ${flagR} m count with care`, followed: mine.filter((r) => located(r) && !outside(r) && (perDay ? s.busiest[mine.indexOf(r)] : records.get(r.id).busiest_minute) < L.fast_impossible).length,
      level: LEVELS[level], level_number: level, too_fast: strong("Too fast"), one_spot: strong("Same place") || strong("Possible shared handover point"), location_missing: strong("No location"), outside_working_hours: strong("Outside working hours"), reason: found.length ? found.sort((a, b) => b.level - a.level).map((f) => f.reason).join(". ") : "Nothing unusual",
      spot_lat: spot?.lat ?? null, spot_lon: spot?.lon ?? null, coordinates: perDay ? null : at.map((r) => `${r.lat.toFixed(6)} ${r.lon.toFixed(6)}`).join("; ") || null };
    if (!perDay) for (const f of found) findings.push({ distributor: row.distributor, cycleid: row.cycleid, check: f.check, level: LEVELS[f.level], reason: f.reason, spot_lat: row.spot_lat, spot_lon: row.spot_lon, records: mine.length });
    return row;
  };
  for (const mine of groupBy(rows, (r) => `${r.distributor}/${r.cycleid}`).values()) workers.push(summarise(mine, false));
  for (const mine of groupBy(rows, (r) => `${r.distributor}/${r.dayid}`).values()) days.push(summarise(mine, true));
  return { records: [...records.values()], workers, days, findings };
}
