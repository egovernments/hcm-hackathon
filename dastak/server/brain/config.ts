/**
 * The brain's view of the tenant config.
 *
 * `config/tenants/kb.json` carries SMC campaign keys (campaign block, age
 * bands, per-field applicability) that the shared `TenantConfig` type does not
 * know about. The shared loader parses the whole file, so the extra keys are
 * present at runtime - this module just types and checks them. The shared
 * `config/index.ts` is owned by S1 and is not edited from here.
 *
 * SOP scenarios live in their own per-campaign file, `config/sops/<sop>.json`,
 * named by the tenant's `sop` key. Each SOP step carries its own `ifMissed`
 * severity (blocking or advisory) - nothing about which steps block lives in
 * code. The tenant file's `sopScenarios` array stays empty (the shared loader
 * requires the key) and is replaced here by the SOP file's scenarios.
 */

import fs from 'node:fs';
import path from 'node:path';

import {
  loadTenantConfig,
  type MandatoryField,
  type ProductConfig,
  type TenantConfig,
} from '../../config';

export interface AgeBand {
  id: string;
  label: string;
  minAgeMonths: number;
  maxAgeMonths: number;
  productVariantId: string;
}

export interface CampaignConfig {
  draft: boolean;
  id: string;
  name: string;
  medicine: string;
  /** DOT N and the MVP's one-visit shape, for the prompt. */
  deliveryType?: string;
  eligibility: { minAgeMonths: number; maxAgeMonths: number; note?: string };
  /** Age is a mandatory field for children younger than this many years. */
  ageMandatoryUnderYears: number;
  dosesPerEligibleChild: number;
  ageBands: AgeBand[];
  sickChildRule: string;
  /** Vomiting within 30 minutes: an SOP message only, no HCM redose record. */
  vomitingRule?: string;
  /** The only reasons a Dastak skip may carry. */
  skipReasons?: string[];
}

export interface BrainProduct extends ProductConfig {
  ageBandId?: string;
}

export interface BrainMandatoryField extends MandatoryField {
  /** When set, the field is mandatory only for children under this age. */
  appliesToChildrenUnderYears?: number;
}

/** What missing an SOP step does: blocking stops the visit, advisory is read out once. */
export type SopStepSeverity = 'blocking' | 'advisory';

/** One line of a scenario's SOP, with its own severity when missed. */
export interface SopStep {
  item: string;
  ifMissed: SopStepSeverity;
}

/** A scenario as the SOP file writes it: every action and message is a step. */
export interface BrainSopScenario {
  id: string;
  /** Marks a scenario as a stand-in, not a real campaign SOP. */
  draft: boolean;
  /** Phrases in the transcript that suggest this scenario. */
  cues: string[];
  requiredActions: SopStep[];
  messages: SopStep[];
  /** How a door in this scenario is filed in HCM. */
  hcmOutcome: 'delivered' | 'refused' | 'referred' | 'closed' | 'ineligible';
}

/** Frame budget for the Claude call: both numbers live in the tenant file. */
export interface FramesConfig {
  /** At most this many frames per visit, evenly spaced, first and last always kept. */
  maxPerVisit: number;
  /** Frames larger than this on their long side are downscaled to it. */
  longSidePx: number;
}

/** The shape of `config/sops/<name>.json`. */
export interface SopFile {
  draft: boolean;
  campaign: string;
  scenarios: BrainSopScenario[];
}

export interface BrainTenantConfig extends Omit<TenantConfig, 'sopScenarios'> {
  /** HCM campaign name ("Dastak_Dec_2026"); the projectId placeholder is resolved by it. */
  projectName?: string;
  /** Which `config/sops/<sop>.json` file holds this tenant's SOP scenarios. */
  sop: string;
  campaign: CampaignConfig;
  products: BrainProduct[];
  mandatoryFields: BrainMandatoryField[];
  frames: FramesConfig;
  /** Loaded from the SOP file, never from the tenant file. */
  sopScenarios: BrainSopScenario[];
}

function sopsDir(): string {
  const candidates = [
    path.resolve(__dirname, '..', '..', '..', 'config', 'sops'), // dist/server/brain -> app root
    path.resolve(__dirname, '..', '..', 'config', 'sops'), // running from source
    path.resolve(process.cwd(), 'config', 'sops'),
  ];
  return candidates.find((c) => fs.existsSync(c)) ?? candidates[0]!;
}

const sopCache = new Map<string, BrainSopScenario[]>();

function loadSopScenarios(name: string): BrainSopScenario[] {
  const cached = sopCache.get(name);
  if (cached) return cached;

  const file = path.join(sopsDir(), `${name}.json`);
  if (!fs.existsSync(file)) {
    throw new Error(`no SOP file for "${name}" (looked for ${file})`);
  }

  const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as SopFile;
  assertSopFileUsable(parsed, file);

  sopCache.set(name, parsed.scenarios);
  return parsed.scenarios;
}

/** Enough validation to catch a truncated or wrong-shaped SOP file at boot. */
function assertSopFileUsable(sop: SopFile, file: string): void {
  if (!Array.isArray(sop.scenarios) || sop.scenarios.length === 0) {
    throw new Error(`SOP file ${file} has no scenarios`);
  }
  for (const scenario of sop.scenarios) {
    if (!scenario.id) throw new Error(`SOP file ${file}: a scenario has no id`);
    const steps = [...(scenario.requiredActions ?? []), ...(scenario.messages ?? [])];
    if (steps.length === 0) {
      throw new Error(`SOP file ${file}, scenario "${scenario.id}": no steps`);
    }
    for (const step of steps) {
      if (typeof step?.item !== 'string' || step.item === '') {
        throw new Error(`SOP file ${file}, scenario "${scenario.id}": every step needs an "item"`);
      }
      if (step.ifMissed !== 'blocking' && step.ifMissed !== 'advisory') {
        throw new Error(
          `SOP file ${file}, scenario "${scenario.id}", step "${step.item}": ` +
            `ifMissed must be "blocking" or "advisory", got ${JSON.stringify(step.ifMissed)}`,
        );
      }
    }
  }
}

export function loadBrainConfig(tenantId?: string): BrainTenantConfig {
  const config = loadTenantConfig(tenantId) as unknown as BrainTenantConfig;
  if (!config.campaign?.ageBands?.length) {
    throw new Error(
      `tenant config for "${config.tenantId}" has no campaign.ageBands - the brain cannot dose without them`,
    );
  }
  if (!config.sop) {
    throw new Error(
      `tenant config for "${config.tenantId}" names no SOP file ("sop") - the brain has no scenarios without one`,
    );
  }
  if (!(config.frames?.maxPerVisit > 0) || !(config.frames?.longSidePx > 0)) {
    throw new Error(
      `tenant config for "${config.tenantId}" needs a frames block ` +
        `(frames.maxPerVisit, frames.longSidePx) - the frame budget lives in config, not code`,
    );
  }
  return { ...config, sopScenarios: loadSopScenarios(config.sop) };
}
