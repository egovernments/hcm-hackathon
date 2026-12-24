import { z } from "zod";
import { BoundaryCode, CampaignNumber, CampaignStatus, EpochMs, HierarchyType, IntegratedTaskCode, InterventionCode, ProductVariantId, ProjectTypeCode } from "./brandedTypes";

/**
 * CampaignDetails.additionalDetails.integratedCampaign — one campaign that delivers several tasks
 * (e.g. Malaria + Polio + Vitamin A), with each boundary delivering only its own subset.
 * How each task is delivered (cycles, doses, age rules) stays in deliveryRules, linked by projectType.
 */
const epochMs = z.number().int().positive().transform(v => v as EpochMs);
const taskCode = z.string().min(1).max(64).transform(v => v as IntegratedTaskCode);
const campaignNumber = z.string().min(1).max(128).transform(v => v as CampaignNumber);
const boundaryCode = z.string().min(1).max(64).transform(v => v as BoundaryCode);
const window = { startDate: epochMs.optional(), endDate: epochMs.optional() };

export const integratedCampaignSchema = z.object({
    tasks: z.array(z.object({
        code: taskCode,
        name: z.string().min(1).max(128),
        projectType: z.string().min(1).max(128).transform(v => v as ProjectTypeCode),
        campaignNumber: campaignNumber.optional(),
        ...window
    })).min(1),
    boundaryTasks: z.array(z.object({
        boundaryCode,
        tasks: z.array(z.object({ code: taskCode, ...window })).min(1)
    })).min(1)
});

export type IntegratedCampaignConfig = z.infer<typeof integratedCampaignSchema>;

/** A village of the merged campaign's hierarchy, and the same village under its code in other hierarchies. */
const villageMappingSchema = z.object({
    boundaryCode,
    similarVillage: z.array(z.object({
        hierarchyType: z.string().min(1).max(128).transform(v => v as HierarchyType),
        boundaryCode,
        confidence: z.number().min(0).max(1)
    })).min(1)
});

export type VillageMapping = z.infer<typeof villageMappingSchema>;

/** Same block when it only names existing campaigns: project-factory writes tasks and boundaryTasks from them. */
export const campaignMergeSchema = z.object({
    sourceCampaigns: z.array(campaignNumber).min(2).max(20),
    tasks: z.array(z.object({ code: taskCode, name: z.string().min(1).max(128).optional() })).optional(),
    villages: z.array(villageMappingSchema).min(1).optional()
});

export type CampaignMergeRequest = z.infer<typeof campaignMergeSchema>;

/** The block as stored for a merged campaign. */
export interface MergedCampaignConfig extends IntegratedCampaignConfig {
    sourceCampaigns: CampaignNumber[];
    villages?: VillageMapping[];
    notes: string[];
}

export interface DoseProduct {
    productVariantId?: ProductVariantId;
    name?: string;
    quantity?: number;
}

export interface DoseCriterion {
    condition?: string | null;
    ProductVariants?: DoseProduct[];
}

export interface DeliveryRuleCycle {
    id?: number | string;
    deliveries?: { doseCriteria?: DoseCriterion[] }[];
    startDate?: number;
    endDate?: number;
    [key: string]: unknown;
}

/** The parts of a deliveryRules entry this feature reads; everything else passes through untouched. */
export interface DeliveryRule {
    id?: string;
    code?: string;
    group?: string;
    beneficiaryType?: string;
    resources?: { productVariantId?: ProductVariantId; name?: string }[];
    taskProcedure?: string[];
    cycles?: DeliveryRuleCycle[];
    [key: string]: unknown;
}

/** One task as stamped on a boundary's project (project.additionalDetails.integratedTasks). */
export interface IntegratedTask {
    code: IntegratedTaskCode;
    name: string;
    startDate: EpochMs;
    endDate: EpochMs;
    campaignNumber?: CampaignNumber;
    projectType: DeliveryRule;
}

/** One criterion as the field app reads it: conditions in its grammar, optional one-per-N-members quantity. */
export interface InterventionCriterion {
    condition: string;
    perMembers?: number;
    ProductVariants: { productVariantId: ProductVariantId; name: string; quantity: number }[];
}

/** One delivery the field app shows (project.additionalDetails.interventions). */
export interface Intervention {
    code: InterventionCode;
    name: string;
    beneficiaryType: string;
    startDate: EpochMs;
    endDate: EpochMs;
    campaignNumber?: CampaignNumber;
    doseCriteria: InterventionCriterion[];
}

export interface CampaignBoundary {
    code: BoundaryCode;
    type?: string;
    parent?: BoundaryCode | null;
    includeAllChildren?: boolean;
    insertedAfter?: boolean;
    [key: string]: unknown;
}

/** The parts of a stored campaign the merge reads. */
export interface SourceCampaign {
    campaignNumber: CampaignNumber;
    projectType: ProjectTypeCode;
    hierarchyType: HierarchyType;
    status?: CampaignStatus;
    startDate?: EpochMs | null;
    endDate?: EpochMs | null;
    deliveryRules?: DeliveryRule[];
    boundaries?: CampaignBoundary[];
    additionalDetails?: { integratedCampaign?: unknown };
}

export interface MergedCampaign {
    integratedCampaign: MergedCampaignConfig;
    projectType: ProjectTypeCode;
    hierarchyType: HierarchyType;
    startDate: EpochMs;
    endDate: EpochMs;
    deliveryRules: DeliveryRule[];
    boundaries: CampaignBoundary[];
}

/** Entry of the boundary map used while creating projects. */
export interface ProjectBoundaryNode {
    type: string;
    parent: string | null;
    projectId?: string;
    integratedTasks?: IntegratedTask[];
}
