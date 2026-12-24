import { RequestInfo } from "../config/models/requestInfoSchema";
import { CampaignNumber, CampaignStatus, EpochMs, HierarchyType, MdmsSchemaCode, ProjectTypeCode, TenantId } from "../config/models/brandedTypes";
import { CampaignMergeRequest, DeliveryRule, SourceCampaign, VillageMapping, campaignMergeSchema } from "../config/models/integratedCampaign";
import { campaignStatuses } from "../config/constants";
import { searchBoundaryRelationshipData, searchMDMSDataViaV2Api } from "../api/coreApis";
import { searchProjectCampaignResourcData } from "../utils/campaignUtils";
import { getAllBoundariesFromCampaign } from "../utils/onGoingCampaignUpdateUtils";
import { findTypesWithoutRule, mergeCampaigns, needsChildBoundaries } from "../utils/campaignMergeUtils";
import { indexHierarchy, moveToHierarchy, needsVillages, noteWeakMatches, readSameVillages } from "../utils/similarVillageUtils";
import { throwError } from "../utils/genericUtils";
import { logger } from "../utils/logger";

const PROJECT_TYPES_SCHEMA = "HCM-PROJECT-TYPES.projectTypes" as MdmsSchemaCode;

interface CampaignDetailsInput {
    tenantId: TenantId;
    parentId?: string | null;
    hierarchyType?: HierarchyType;
    projectType?: ProjectTypeCode;
    startDate?: EpochMs;
    endDate?: EpochMs;
    additionalDetails?: Record<string, unknown>;
    [key: string]: unknown;
}

interface CampaignRequest {
    body: {
        RequestInfo?: RequestInfo;
        CampaignDetails: CampaignDetailsInput;
        ExistingCampaignDetails?: { campaignNumber?: CampaignNumber; additionalDetails?: Record<string, unknown> };
    };
}

function rejectMerge(reason: string): never {
    throwError("COMMON", 400, "VALIDATION_ERROR", `The campaigns cannot be merged: ${reason}`);
    throw new Error(reason);
}

function namesSources(block: unknown): boolean {
    return typeof block === "object" && block !== null && "sourceCampaigns" in block;
}

/**
 * The merge asked for, if any. The console rebuilds additionalDetails when it saves and drops the block, so
 * a merged campaign stays merged unless the request sets the block itself (null turns the merge off).
 */
function readMergeRequest({ CampaignDetails, ExistingCampaignDetails }: CampaignRequest["body"]): CampaignMergeRequest | null {
    if (CampaignDetails.parentId) return null;
    const requested = CampaignDetails.additionalDetails?.integratedCampaign;
    const block = requested === undefined ? ExistingCampaignDetails?.additionalDetails?.integratedCampaign : requested;
    if (!namesSources(block)) return null;
    const parsed = campaignMergeSchema.safeParse(block);
    if (!parsed.success) return rejectMerge(parsed.error.issues.map(issue => `${issue.path.join(".")}: ${issue.message}`).join("; "));
    const { sourceCampaigns } = parsed.data;
    if (new Set(sourceCampaigns).size !== sourceCampaigns.length) return rejectMerge("a campaign is named twice");
    if (ExistingCampaignDetails?.campaignNumber && sourceCampaigns.includes(ExistingCampaignDetails.campaignNumber)) return rejectMerge("a campaign cannot be merged into itself");
    return parsed.data;
}

/** A child campaign shares its parent's number, so while a change is being drafted two rows are active; only the created one counts. */
async function loadSource(tenantId: TenantId, campaignNumber: CampaignNumber): Promise<SourceCampaign> {
    const { responseData } = await searchProjectCampaignResourcData({ tenantId, campaignNumber });
    const rows = responseData as SourceCampaign[];
    const candidates = rows.length > 1 ? rows.filter(row => row.status === (campaignStatuses.inprogress as CampaignStatus)) : rows;
    if (rows.length === 0) return rejectMerge(`campaign ${campaignNumber} was not found`);
    if (candidates.length !== 1) return rejectMerge(`campaign ${campaignNumber} has a change in progress; finish or cancel it first`);
    const [source] = candidates;
    if (source.status === (campaignStatuses.cancelled as CampaignStatus)) return rejectMerge(`campaign ${campaignNumber} is cancelled`);
    return source;
}

async function withChildBoundaries(tenantId: TenantId, source: SourceCampaign): Promise<SourceCampaign> {
    if (!source.boundaries?.some(boundary => boundary.includeAllChildren)) return source;
    return { ...source, boundaries: await getAllBoundariesFromCampaign({ ...source, tenantId }) };
}

interface MovedSources { sources: SourceCampaign[]; notes: string[] }

/**
 * Sources planned in another hierarchy are moved to the merged campaign's, village by village, where villages
 * says which are the same. A pair under the sure confidence is used all the same, with a note for each.
 */
async function moveSources(details: CampaignDetailsInput, sources: SourceCampaign[], villages: VillageMapping[] | undefined, requestInfo?: RequestInfo): Promise<MovedSources> {
    const hierarchyType = details.hierarchyType ?? sources[0].hierarchyType;
    if (!villages || sources.every(source => source.hierarchyType === hierarchyType)) return { sources, notes: [] };
    const relationships = await searchBoundaryRelationshipData(details.tenantId, hierarchyType, true, true, false, undefined, requestInfo);
    const tree = indexHierarchy(relationships?.TenantBoundary?.[0]?.boundary ?? []);
    const moved: SourceCampaign[] = [];
    const notes: string[] = [];
    for (const source of sources) {
        if (source.hierarchyType === hierarchyType) { moved.push(source); continue; }
        try {
            const read = readSameVillages(villages, source.hierarchyType, tree);
            const listed = needsVillages(source, read.same) ? await withChildBoundaries(details.tenantId, source) : source;
            moved.push(moveToHierarchy(listed, hierarchyType, read.same, tree));
            notes.push(...noteWeakMatches(listed, read));
        } catch (error: unknown) {
            return rejectMerge(error instanceof Error ? error.message : String(error));
        }
    }
    return { sources: moved, notes };
}

/** Not cached: the MDMS cache key leaves out the code filter, so another type's record could come back. */
async function loadProjectType(tenantId: TenantId, code: ProjectTypeCode, requestInfo?: RequestInfo): Promise<DeliveryRule | undefined> {
    const response = await searchMDMSDataViaV2Api({ MdmsCriteria: { tenantId, schemaCode: PROJECT_TYPES_SCHEMA, filters: { code } } }, false, requestInfo);
    return response?.mdms?.map(record => record.data as DeliveryRule).find(rule => rule?.code === code);
}

/**
 * Fills a campaign that names other campaigns (additionalDetails.integratedCampaign.sourceCampaigns) with
 * their combined rules, boundaries and tasks per boundary, before it is validated and saved like any other.
 * The sources are only read. Does nothing for other campaigns.
 */
export async function mergeSourceCampaigns(request: CampaignRequest): Promise<void> {
    const { CampaignDetails: details, ExistingCampaignDetails, RequestInfo: requestInfo } = request.body;
    const mergeRequest = readMergeRequest(request.body);
    if (!mergeRequest) return;
    if (!details.tenantId) return rejectMerge("tenantId is required");
    if (details.tenantId !== requestInfo?.userInfo?.tenantId) return rejectMerge("tenantId is not matching with userInfo");

    const named: SourceCampaign[] = [];
    for (const campaignNumber of mergeRequest.sourceCampaigns) named.push(await loadSource(details.tenantId, campaignNumber));
    const { sources: loaded, notes } = await moveSources(details, named, mergeRequest.villages, requestInfo);
    const listChildren = needsChildBoundaries(loaded);
    const sources: SourceCampaign[] = [];
    for (const source of loaded) sources.push(listChildren ? await withChildBoundaries(details.tenantId, source) : source);
    const projectTypes = new Map<ProjectTypeCode, DeliveryRule>();
    for (const code of findTypesWithoutRule(sources).filter(Boolean)) {
        const projectType = await loadProjectType(details.tenantId, code, requestInfo);
        if (projectType) projectTypes.set(code, projectType);
    }
    applyMerge(details, ExistingCampaignDetails?.additionalDetails, sources, projectTypes, mergeRequest, notes);
}

function applyMerge(details: CampaignDetailsInput, savedDetails: Record<string, unknown> | undefined, sources: SourceCampaign[], projectTypes: Map<ProjectTypeCode, DeliveryRule>, mergeRequest: CampaignMergeRequest, villageNotes: string[]): void {
    try {
        const { integratedCampaign, projectType, ...merged } = mergeCampaigns(sources, projectTypes, mergeRequest, details);
        integratedCampaign.notes.push(...villageNotes);
        if (details.hierarchyType && details.hierarchyType !== merged.hierarchyType) throw new Error(`they use the hierarchy ${merged.hierarchyType}, not ${details.hierarchyType}`);
        Object.assign(details, merged, {
            projectType: details.projectType ?? projectType,
            additionalDetails: { ...(details.additionalDetails ?? savedDetails), integratedCampaign }
        });
        logger.info(`Merged campaigns ${mergeRequest.sourceCampaigns.join(", ")} into one with ${merged.boundaries.length} boundaries`);
        integratedCampaign.notes.forEach(note => logger.warn(`Campaign merge: ${note}`));
    } catch (error: unknown) {
        rejectMerge(error instanceof Error ? error.message : String(error));
    }
}
