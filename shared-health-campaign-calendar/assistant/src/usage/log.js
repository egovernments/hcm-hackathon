// The list of what happened. Lines are only added. No names of people, emails, phone numbers or addresses of computers.
import { dayInZone } from '../dates.js';

const MOST = 20000;

export function createLog(store, timeZone) {
  store.run(`CREATE TABLE IF NOT EXISTS usage_event (
    n INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, kind TEXT NOT NULL, organisation TEXT, campaign TEXT, clash TEXT, data TEXT)`);
  const shape = (r) => ({ at: r.at, day: dayInZone(Date.parse(r.at), timeZone), kind: r.kind, organisation: r.organisation, campaign: r.campaign, clash: r.clash, data: r.data ? JSON.parse(r.data) : {} });
  return {
    add: (kind, { organisation = null, campaign = null, clash = null, data = null, at = new Date().toISOString() } = {}) =>
      store.run('INSERT INTO usage_event (at, kind, organisation, campaign, clash, data) VALUES (?,?,?,?,?,?)', at, kind, organisation, campaign, clash, data && JSON.stringify(data)),
    // By time and then by number: a sample or a late message may be older than the line before it.
    list: () => store.all('SELECT * FROM (SELECT * FROM usage_event ORDER BY at DESC, n DESC LIMIT ?) ORDER BY at, n', MOST).map(shape),
    forget: (before) => store.run('DELETE FROM usage_event WHERE at < ?', before),
  };
}
