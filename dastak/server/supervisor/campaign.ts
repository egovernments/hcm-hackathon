/**
 * The campaign facts the supervisor's evidence needs: age bands, products and
 * SOP step ids, all read from the tenant's own config (`config/tenants/*.json`
 * and the SOP file it names). Nothing here changes the brain: this only reads
 * the same files it reads.
 */

import { loadBrainConfig } from '../brain/config';

export interface Band {
  /** `campaign.ageBands[].id`, for example `spaq_1`. */
  id: string;
  minAgeMonths: number;
  maxAgeMonths: number;
}

export interface CampaignFacts {
  ageBands: Band[];
  /** Product names, with the band each one is for. */
  products: Array<{ name: string; ageBandId?: string }>;
  /**
   * SOP line, as the brain copies it into `VisitResult.sop[].item`, to the
   * step's id. Lets evidence keep the id and drop the wording.
   */
  stepIds: Map<string, string>;
}

let cached: CampaignFacts | null = null;

/** The current tenant's facts, read once. */
export function campaignFacts(): CampaignFacts {
  if (cached) return cached;
  const config = loadBrainConfig();
  const stepIds = new Map<string, string>();
  for (const scenario of config.sopScenarios) {
    for (const step of [...scenario.requiredActions, ...scenario.messages]) stepIds.set(step.item, step.id);
  }
  cached = {
    ageBands: config.campaign.ageBands.map(({ id, minAgeMonths, maxAgeMonths }) => ({ id, minAgeMonths, maxAgeMonths })),
    products: config.products.map((p) => ({ name: p.name, ...(p.ageBandId ? { ageBandId: p.ageBandId } : {}) })),
    stepIds,
  };
  return cached;
}

/** Test seam. */
export function clearCampaignFactsCache(): void {
  cached = null;
}

function norm(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
}

/**
 * The band for an age in years, the way the brain counts it: rounded to whole
 * months. Null when the age is unknown or outside every band.
 */
export function bandFor(ageYears: number | undefined | null, facts: CampaignFacts): Band | null {
  if (ageYears === null || ageYears === undefined || !Number.isFinite(ageYears)) return null;
  const months = Math.round(ageYears * 12);
  return facts.ageBands.find((b) => months >= b.minAgeMonths && months <= b.maxAgeMonths) ?? null;
}

/** The product due for a band, by name. */
export function productFor(band: Band | null, facts: CampaignFacts): string | null {
  if (!band) return null;
  return facts.products.find((p) => p.ageBandId === band.id)?.name ?? null;
}

/**
 * The product a spoken or seen pack names, by its exact product name, as the
 * brain's own wrong-pack check matches it. "spaq" alone names no product.
 */
export function productNamed(packGiven: string | undefined, facts: CampaignFacts): string | null {
  const wanted = norm(packGiven ?? '');
  if (!wanted) return null;
  return facts.products.find((p) => norm(p.name) === wanted)?.name ?? null;
}
