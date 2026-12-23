// Brings HCM campaigns in again and again, and never loses the last good copy when HCM is down.
import { note, saveCampaign, campaignId } from './campaigns.js';
import { mapCampaign } from './hcm/map.js';

const DAY = 86400000;

async function inBatches(items, size, work) {
  const queue = [...items];
  await Promise.all(Array.from({ length: Math.min(size, queue.length) }, async () => {
    while (queue.length) await work(queue.shift());
  }));
}

export function createSync({ store, client, config, log = () => {} }) {
  let running = null;

  async function run() {
    const tried = new Date().toISOString();
    try {
      const from = Date.now() - config.sync.daysBack * DAY;
      const to = Date.now() + config.sync.daysAhead * DAY;
      const rows = await client.campaigns(from, to);
      const known = store.get("SELECT count(*) AS n FROM campaign WHERE source = 'hcm' AND active = 1").n;
      // An empty answer after a full one is more likely a login or access problem than every campaign being gone.
      if (!rows.length && known) throw new Error('HCM returned no campaigns, so the last good copy is kept');

      // Editing a campaign's areas makes a new version with the same number. Keep the newest.
      const newest = new Map();
      const age = (r) => Number(r.auditDetails?.lastModifiedTime ?? r.auditDetails?.createdTime ?? 0);
      for (const row of rows) {
        const key = row.campaignNumber || row.id;
        if (!newest.has(key) || age(row) >= age(newest.get(key))) newest.set(key, row);
      }

      const names = new Map();
      for (const hierarchy of new Set(rows.map((r) => r.hierarchyType).filter(Boolean))) {
        try {
          names.set(hierarchy, await client.placeNames(hierarchy));
        } catch (error) {
          log(`place names not read: ${error.message}`);
        }
      }

      const summary = { found: newest.size, added: 0, changed: 0, same: 0, notRead: 0, noDistrict: 0, removed: 0 };
      await inBatches(newest.values(), 4, async (row) => {
        try {
          if (!row.projectId) throw new Error('no project yet');
          const project = await client.project(row.projectId);
          const campaign = mapCampaign(row, project, names.get(row.hierarchyType) ?? new Map(), { ...config.hcm, timeZone: config.timeZone });
          if (!campaign.areas.length) { summary.noDistrict += 1; return; }
          summary[saveCampaign(store, campaign, 'HCM').outcome] += 1;
        } catch (error) {
          summary.notRead += 1;
          log(`campaign ${row.campaignNumber || row.id} not read: ${error.message}`);
        }
      });

      // A campaign that HCM no longer returns was cancelled or moved out of the period.
      const present = new Set([...newest.keys()].map((key) => campaignId('hcm', key)));
      for (const { id } of store.all("SELECT id FROM campaign WHERE source = 'hcm' AND active = 1")) {
        if (present.has(id)) continue;
        store.run('UPDATE campaign SET active = 0 WHERE id = ?', id);
        note(store, id, 'removed', null, null, 'HCM');
        summary.removed += 1;
      }
      const problem = summary.notRead ? `${summary.notRead} campaigns could not be read this time` : null;
      store.run(`INSERT INTO sync_state (id, last_ok, last_try, problem, summary) VALUES (1,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET last_ok=excluded.last_ok, last_try=excluded.last_try, problem=excluded.problem, summary=excluded.summary`,
      new Date().toISOString(), tried, problem, JSON.stringify(summary));
      return summary;
    } catch (error) {
      store.run(`INSERT INTO sync_state (id, last_try, problem) VALUES (1,?,?)
        ON CONFLICT(id) DO UPDATE SET last_try=excluded.last_try, problem=excluded.problem`, tried, error.message);
      log(`HCM sync failed: ${error.message}`);
      return null;
    }
  }

  return {
    // Two callers at once share one run.
    now: () => (running ??= run().finally(() => { running = null; })),
    state() {
      const row = store.get('SELECT * FROM sync_state WHERE id = 1');
      return { lastGood: row?.last_ok ?? null, lastTry: row?.last_try ?? null, problem: row?.problem ?? null, summary: row?.summary ? JSON.parse(row.summary) : null };
    },
  };
}
