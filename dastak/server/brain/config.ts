/**
 * The brain's view of the tenant config.
 *
 * `config/tenants/kb.json` carries SMC campaign keys (campaign block, age
 * bands, per-field applicability) that the shared `TenantConfig` type does not
 * know about. The shared loader parses the whole file, so the extra keys are
 * present at runtime - this module just types and checks them. The shared
 * `config/index.ts` is owned by S1 and is not edited from here.
 */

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

export interface BrainTenantConfig extends TenantConfig {
  /** HCM campaign name ("Dastak_Dec_2026"); the projectId placeholder is resolved by it. */
  projectName?: string;
  campaign: CampaignConfig;
  products: BrainProduct[];
  mandatoryFields: BrainMandatoryField[];
}

export function loadBrainConfig(tenantId?: string): BrainTenantConfig {
  const config = loadTenantConfig(tenantId) as BrainTenantConfig;
  if (!config.campaign?.ageBands?.length) {
    throw new Error(
      `tenant config for "${config.tenantId}" has no campaign.ageBands - the brain cannot dose without them`,
    );
  }
  return config;
}
