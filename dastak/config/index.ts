/**
 * Tenant configuration.
 *
 * Nothing campaign-specific or state-specific belongs in Dastak's code. Every
 * such value is read from `config/tenants/<TENANT>.json` and, where HCM/MDMS
 * can tell us the real answer, overlaid at runtime by what we read from HCM.
 *
 * The file is the fallback and the shape definition; HCM is the truth.
 */

import fs from 'node:fs';
import path from 'node:path';

// ---------------------------------------------------------------------------
// Shape
// ---------------------------------------------------------------------------

/** A product a worker can hand over, and how Dastak names it aloud. */
export interface ProductConfig {
  /** HCM `TaskResource.productVariantId`. Resolve from HCM product variant search. */
  productVariantId: string;
  /** What the worker calls it. Used in speech, both directions. */
  name: string;
  /** Other words the worker might say for it, for matching the transcript. */
  aliases: string[];
  /** Unit the quantity is counted in, for the readback ("3 nets"). */
  unit: string;
}

/**
 * How many units a household is due.
 *
 * `per_members`: ceil(memberCount / membersPerUnit) * unitsPer, clamped to
 * [min, max]. "1 net per 2 members, round up" is membersPerUnit 2, unitsPer 1.
 */
export interface QuantityRule {
  kind: 'per_members' | 'fixed';
  membersPerUnit: number;
  unitsPer: number;
  rounding: 'up' | 'down' | 'nearest';
  min: number;
  /** null = no cap. */
  max: number | null;
}

/** Where a required value comes from — and therefore whether voice ever asks for it. */
export type FieldSource =
  /** The worker says it at the door. */
  | 'speech'
  /** The phone supplies it (GPS, clock, camera). */
  | 'device'
  /** Dastak or HCM generates it. NEVER asked by voice. */
  | 'system'
  /** This config or HCM/MDMS supplies it. NEVER asked by voice. */
  | 'config';

/**
 * One field HCM requires, and how Dastak obtains it.
 *
 * `askByVoice` is the point of this list: a system-generated individual id is
 * mandatory for HCM and must never be read out at a door, while a head of
 * household's name is mandatory and must be. Only `askByVoice: true` fields
 * can ever become a `mandatory_field` gap.
 */
export interface MandatoryField {
  entity: 'household' | 'householdMember' | 'individual' | 'projectBeneficiary' | 'projectTask';
  /** Dotted path on the HCM entity, e.g. "address.latitude". */
  field: string;
  source: FieldSource;
  askByVoice: boolean;
  /** What the earphone says when this is missing. Required when askByVoice. */
  prompt?: string;
  note?: string;
}

/** One line of an SOP: something the worker must do, or must say. */
export interface SopItem {
  item: string;
  kind: 'action' | 'message';
}

/**
 * A delivery scenario and the SOP that goes with it.
 *
 * DRAFT in the shipped config. These are placeholders written from the generic
 * HCM delivery flow, NOT from any real campaign SOP. The campaign's actual SOP
 * replaces them before this is used with real workers.
 */
export interface SopScenario {
  id: string;
  /** Marks a scenario as a stand-in. True for every scenario we wrote ourselves. */
  draft: boolean;
  /** Phrases in the transcript that suggest this scenario. */
  cues: string[];
  requiredActions: string[];
  messages: string[];
  /** How a door in this scenario is filed in HCM. */
  hcmOutcome: 'delivered' | 'refused' | 'referred' | 'closed' | 'ineligible';
  /** SOP lines that, if missed, block filing until the worker fixes them. */
  blockingIfMissed: string[];
}

/** The five outcomes a door can have. Mirrors `HcmOutcome` in `contracts/`. */
export type OutcomeId = 'delivered' | 'refused' | 'referred' | 'closed' | 'ineligible';

/**
 * How one outcome becomes an HCM project task.
 *
 * `resources` is not a style choice. HCM couples resources and status in
 * BOTH directions: a status in its no-resource list must have empty
 * resources, and any other status must have some. Getting it backwards is a
 * non-recoverable rejection, so it is config rather than a guess at call time.
 */
export interface OutcomeMapping {
  /** A `TaskStatus` enum value, or null when the outcome writes no task at all. */
  taskStatus: string | null;
  resources: 'required' | 'empty';
  note?: string;
}

/** Referral vocabulary. HCM validates none of it — it is MDMS convention. */
export interface ReferralConfig {
  /** MDMS schema holding the real reason list. */
  mdmsSchemaCode: string;
  /** Used until MDMS has been read. */
  fallbackReasons: string[];
}

/** The voice the phone speaks the lines in. */
export interface SpeechVoiceConfig {
  /** BCP 47 language tag, such as `en-IN`. */
  lang: string;
}

/**
 * Short sounds in the earphone (#445). `enabled` false, or the block absent,
 * keeps the spoken lines only. Each sound can be turned off alone; a missing
 * one counts as on. `processing` off brings back "Checking" and "Still
 * checking/saving".
 */
export interface SoundsConfig {
  enabled: boolean;
  /** A soft tick while waiting for the brain or a save. */
  processing?: boolean;
  /** A rising chime before "Saved". */
  saved?: boolean;
  /** A falling low buzz before any spoken failure. */
  failed?: boolean;
}

export interface TenantConfig {
  tenantId: string;
  /** Absent: the phone's default voice. */
  speechVoice?: SpeechVoiceConfig;
  /** Absent: no sounds, spoken lines only. */
  sounds?: SoundsConfig;
  /** HCM project this campaign runs under. Placeholder until read from HCM. */
  projectId: string;
  products: ProductConfig[];
  quantityRule: QuantityRule;
  /** Metres. A household already served inside this radius is a possible match. */
  duplicateRadiusM: number;
  /** Hours. How far back the duplicate check reads Dastak's own record. */
  duplicateRecordHours: number;
  hcmOutcomes: Record<OutcomeId, OutcomeMapping>;
  referral: ReferralConfig;
  mandatoryFields: MandatoryField[];
  sopScenarios: SopScenario[];
}

/**
 * The slice of config HCM/MDMS can answer authoritatively at runtime. Anything
 * present here wins over the file.
 */
/**
 * The slice of config HCM/MDMS can answer authoritatively at runtime.
 *
 * `sopScenarios` is deliberately absent. HCM models `eligibilityCriteria` and
 * `taskProcedure` as free-text string arrays for humans to read — nothing in
 * HCM expresses "the worker must say how to wash the net" in a form a machine
 * can check against. The SOP is genuinely ours; everything else that HCM does
 * model is read from HCM.
 */
export type LiveTenantOverlay = Partial<
  Pick<
    TenantConfig,
    | 'projectId'
    | 'products'
    | 'quantityRule'
    | 'mandatoryFields'
    | 'referral'
    /** From `HCM.APP_CONFIG.PROXIMITY_SEARCH_RANGE` when the tenant sets it. */
    | 'duplicateRadiusM'
  >
>;

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

function tenantsDir(): string {
  const candidates = [
    path.resolve(__dirname, '..', '..', 'config', 'tenants'), // dist/config -> app root
    path.resolve(__dirname, 'tenants'), // running from source
    path.resolve(process.cwd(), 'config', 'tenants'),
  ];
  return candidates.find((c) => fs.existsSync(c)) ?? candidates[0]!;
}

const cache = new Map<string, TenantConfig>();

/** The tenant used when `TENANT` is unset. The only place this default lives. */
export const DEFAULT_TENANT_ID = 'kb';

/** The tenant this process serves: `TENANT`, else {@link DEFAULT_TENANT_ID}. */
export function currentTenantId(): string {
  return process.env.TENANT ?? DEFAULT_TENANT_ID;
}

/**
 * Load the config for a tenant from disk.
 *
 * Throws if the tenant has no file — an unknown tenant is a deployment mistake
 * worth failing loudly on, and the caller decides whether that is fatal.
 */
export function loadTenantConfig(tenantId: string = currentTenantId()): TenantConfig {
  const cached = cache.get(tenantId);
  if (cached) return cached;

  const file = path.join(tenantsDir(), `${tenantId}.json`);
  if (!fs.existsSync(file)) {
    throw new Error(`no tenant config for "${tenantId}" (looked in ${tenantsDir()})`);
  }

  const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as TenantConfig;
  assertUsable(parsed, file);

  cache.set(tenantId, parsed);
  return parsed;
}

/** Enough validation to catch a truncated or wrong-shaped file at boot. */
function assertUsable(config: TenantConfig, file: string): void {
  const missing: string[] = [];
  if (!config.tenantId) missing.push('tenantId');
  if (!Array.isArray(config.products)) missing.push('products');
  if (!config.quantityRule) missing.push('quantityRule');
  if (typeof config.duplicateRadiusM !== 'number') missing.push('duplicateRadiusM');
  if (typeof config.duplicateRecordHours !== 'number') missing.push('duplicateRecordHours');
  if (!config.hcmOutcomes) missing.push('hcmOutcomes');
  if (!config.referral) missing.push('referral');
  if (!Array.isArray(config.mandatoryFields)) missing.push('mandatoryFields');
  if (!Array.isArray(config.sopScenarios)) missing.push('sopScenarios');
  if (missing.length) {
    throw new Error(`tenant config ${file} is missing: ${missing.join(', ')}`);
  }
}

/**
 * Overlay what we read live from HCM/MDMS onto the file-based config.
 *
 * Replace-not-merge per key: a half-file, half-HCM product list would be worse
 * than either on its own, because a stale placeholder variant id would sit
 * alongside real ones and look just as valid.
 */
export function applyLiveOverlay(base: TenantConfig, live: LiveTenantOverlay): TenantConfig {
  return {
    ...base,
    ...Object.fromEntries(Object.entries(live).filter(([, v]) => v !== undefined && v !== null)),
  };
}

/** Units due for a household of `memberCount` people, per the tenant's rule. */
export function quantityDue(rule: QuantityRule, memberCount: number): number {
  if (rule.kind === 'fixed') return clamp(rule.unitsPer, rule);

  const raw = (memberCount / rule.membersPerUnit) * rule.unitsPer;
  const rounded =
    rule.rounding === 'up'
      ? Math.ceil(raw)
      : rule.rounding === 'down'
        ? Math.floor(raw)
        : Math.round(raw);
  return clamp(rounded, rule);
}

function clamp(n: number, rule: QuantityRule): number {
  const lower = Math.max(n, rule.min);
  return rule.max === null ? lower : Math.min(lower, rule.max);
}

/** Test seam — the cache would otherwise outlive a config change in-process. */
export function clearTenantConfigCache(): void {
  cache.clear();
}
