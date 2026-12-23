/**
 * The days of the current campaign cycle, for the page's day row. The dates are
 * `campaign.cycle` in the tenant config.
 */

import { loadTenantConfig } from '../../config';

/** One day of the cycle: "Day 2" is `{ day: 2, date: '2026-12-23' }`. */
export interface CampaignDay {
  day: number;
  date: string;
}

export interface Cycle {
  startDate: string;
  endDate: string;
}

const DAY_MS = 86_400_000;
/** Longer than any delivery cycle: a longer one is a typing mistake. */
const MAX_DAYS = 31;

/** A real calendar date written YYYY-MM-DD. */
export function isDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(value);
}

/** Every date from start to end, both included. Empty when no cycle is configured. */
export function campaignDays(cycle: Cycle | undefined): CampaignDay[] {
  if (!cycle) return [];
  const { startDate, endDate } = cycle;
  if (!isDay(startDate) || !isDay(endDate)) {
    throw new Error('campaign.cycle needs startDate and endDate as YYYY-MM-DD');
  }
  const start = Date.parse(`${startDate}T00:00:00Z`);
  const count = (Date.parse(`${endDate}T00:00:00Z`) - start) / DAY_MS + 1;
  if (count < 1 || count > MAX_DAYS) throw new Error(`campaign.cycle must span 1 to ${MAX_DAYS} days`);
  return Array.from({ length: count }, (_, i) => ({
    day: i + 1,
    date: new Date(start + i * DAY_MS).toISOString().slice(0, 10),
  }));
}

/** The current tenant's cycle days. */
export function cycleDays(): CampaignDay[] {
  const { campaign } = loadTenantConfig() as unknown as { campaign?: { cycle?: Cycle } };
  return campaignDays(campaign?.cycle);
}
