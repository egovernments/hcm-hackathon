import { BoundaryCode, CampaignNumber, EpochMs, IntegratedTaskCode, ProjectTypeCode } from "../config/models/brandedTypes";
import { CampaignBoundary, CampaignMergeRequest, DeliveryRule, IntegratedCampaignConfig, MergedCampaign, SourceCampaign } from "../config/models/integratedCampaign";
import { getPrimaryRule } from "./integratedCampaignUtils";
import { hasDoseCriteria } from "./interventionUtils";

interface CampaignWindow { startDate: EpochMs; endDate: EpochMs }
type MergedTask = IntegratedCampaignConfig["tasks"][number];
interface SourceTask { task: MergedTask; rule: DeliveryRule; notes: string[] }

/** Types of the sources whose own rules do not say what to give, so the MDMS project type has to. */
export function findTypesWithoutRule(sources: SourceCampaign[]): ProjectTypeCode[] {
    return [...new Set(sources.filter(source => !source.deliveryRules?.some(hasDoseCriteria)).map(source => source.projectType))];
}

/** Everything that makes the campaigns impossible to merge, before looking at their rules. */
export function findSourceErrors(sources: SourceCampaign[]): string[] {
    const errors: string[] = [];
    const hierarchies = [...new Set(sources.map(source => source.hierarchyType))];
    if (hierarchies.length > 1) errors.push(`the campaigns use different boundary hierarchies: ${hierarchies.join(", ")}`);
    const byType = new Map<ProjectTypeCode, CampaignNumber[]>();
    for (const { projectType, campaignNumber } of sources) byType.set(projectType, [...(byType.get(projectType) ?? []), campaignNumber]);
    for (const [type, numbers] of byType) {
        if (numbers.length > 1) errors.push(`${numbers.join(" and ")} are both of type ${type}; only campaigns of different types can be merged`);
    }
    for (const source of sources) {
        if (!source.projectType) errors.push(`${source.campaignNumber} has no campaign type`);
        if (!source.boundaries?.length) errors.push(`${source.campaignNumber} has no boundaries`);
        if (!source.startDate || !source.endDate) errors.push(`${source.campaignNumber} has no dates`);
        if (source.additionalDetails?.integratedCampaign != null) errors.push(`${source.campaignNumber} is itself an integrated campaign; name the campaigns it was made from`);
    }
    return errors;
}

/** Products a rule gives, for rules whose resources list was never filled. */
function withResources(rule: DeliveryRule): DeliveryRule {
    if (rule.resources?.length) return rule;
    const products = (rule.cycles ?? []).flatMap(cycle => (cycle.deliveries ?? []).flatMap(delivery => (delivery.doseCriteria ?? []).flatMap(criterion => criterion.ProductVariants ?? [])));
    const byId = new Map(products.filter(product => product.productVariantId).map(({ productVariantId, name }) => [productVariantId, { productVariantId, name }]));
    return { ...rule, resources: [...byId.values()] };
}

/** The rule of a source: its own, else the project type's, whose sample dates are replaced with the campaign's. */
function selectRule(source: SourceCampaign, projectTypes: Map<ProjectTypeCode, DeliveryRule>, notes: string[]): DeliveryRule {
    const { campaignNumber, projectType: code } = source;
    const own = (source.deliveryRules ?? []).filter(hasDoseCriteria);
    if (own.length > 1) throw new Error(`${campaignNumber} has ${own.length} delivery rules; a campaign with one rule is needed`);
    if (own.length === 1) return withResources({ ...own[0], code });
    const template = projectTypes.get(code);
    if (!template || !hasDoseCriteria(template)) throw new Error(`${campaignNumber} has no delivery rule, and neither has the campaign type ${code}`);
    if (template.cycles?.length !== 1) throw new Error(`${campaignNumber} has no delivery rule, and ${code} has several rounds whose dates are not known; fill its delivery details first`);
    notes.push(`${campaignNumber}: it has no delivery rule, so the standard rule of ${code} is used with the campaign's dates`);
    return withResources({ ...template, code, cycles: [{ ...template.cycles[0], startDate: Number(source.startDate), endDate: Number(source.endDate) }] });
}

/** Delivery runs from the first cycle's start to the last one's end, which can be shorter than the campaign. */
function getRuleWindow(source: SourceCampaign, rule: DeliveryRule): CampaignWindow {
    const cycles = rule.cycles ?? [];
    return {
        startDate: Math.min(...cycles.map(cycle => cycle.startDate ?? Number(source.startDate))) as EpochMs,
        endDate: Math.max(...cycles.map(cycle => cycle.endDate ?? Number(source.endDate))) as EpochMs
    };
}

function toSourceTask(source: SourceCampaign, campaign: CampaignWindow, projectTypes: Map<ProjectTypeCode, DeliveryRule>, name: string | undefined): SourceTask {
    const notes: string[] = [];
    const rule = selectRule(source, projectTypes, notes);
    const own = getRuleWindow(source, rule);
    const startDate = Math.max(own.startDate, campaign.startDate) as EpochMs;
    const endDate = Math.min(own.endDate, campaign.endDate) as EpochMs;
    if (startDate > endDate) throw new Error(`${source.campaignNumber} does not run between the merged campaign's dates`);
    if (startDate !== own.startDate || endDate !== own.endDate) notes.push(`${source.campaignNumber}: its dates are shortened to the merged campaign's`);
    const doses = Math.max(...(rule.cycles ?? []).map(cycle => cycle.deliveries?.length ?? 0));
    if (doses > 1) notes.push(`${source.campaignNumber}: only the first of ${doses} doses per round reaches the field app, which has no follow-up doses`);
    const code = source.projectType as string as IntegratedTaskCode;
    return { task: { code, name: name ?? source.projectType, projectType: source.projectType, campaignNumber: source.campaignNumber, startDate, endDate }, rule, notes };
}

/** Every boundary of any source once, in the sources' order. */
function mergeBoundaries(sources: SourceCampaign[]): CampaignBoundary[] {
    const merged = new Map<BoundaryCode, CampaignBoundary>();
    for (const { insertedAfter, ...boundary } of sources.flatMap(source => source.boundaries ?? [])) {
        if (!merged.has(boundary.code as BoundaryCode)) merged.set(boundary.code as BoundaryCode, { ...boundary, code: boundary.code as BoundaryCode, includeAllChildren: false });
    }
    return [...merged.values()];
}

/** A boundary delivers the tasks of exactly the campaigns that selected it. */
function mergeBoundaryTasks(sources: SourceCampaign[], tasks: MergedTask[]): IntegratedCampaignConfig["boundaryTasks"] {
    const codesByBoundary = new Map<BoundaryCode, Set<IntegratedTaskCode>>();
    sources.forEach((source, index) => {
        for (const { code } of source.boundaries ?? []) {
            codesByBoundary.set(code, (codesByBoundary.get(code) ?? new Set()).add(tasks[index].code));
        }
    });
    return [...codesByBoundary].map(([boundaryCode, codes]) => ({ boundaryCode, tasks: [...codes].map(code => ({ code })) }));
}

/**
 * Turns separate campaigns into one integrated campaign: the same configuration someone would write by
 * hand, so everything after it (validation, projects, product mapping) is the ordinary per-boundary flow.
 * Sources must list every boundary they cover (includeAllChildren already expanded).
 * Throws when the campaigns cannot be merged without guessing.
 */
export function mergeCampaigns(sources: SourceCampaign[], projectTypes: Map<ProjectTypeCode, DeliveryRule>, request: CampaignMergeRequest, dates: Partial<CampaignWindow>): MergedCampaign {
    const errors = findSourceErrors(sources);
    if (errors.length > 0) throw new Error(errors.join("; "));
    const campaign: CampaignWindow = {
        startDate: dates.startDate ?? Math.min(...sources.map(source => Number(source.startDate))) as EpochMs,
        endDate: dates.endDate ?? Math.max(...sources.map(source => Number(source.endDate))) as EpochMs
    };
    const names = new Map((request.tasks ?? []).map(task => [task.code as string, task.name]));
    const converted = sources.map(source => toSourceTask(source, campaign, projectTypes, names.get(source.projectType)));
    const tasks = converted.map(({ task }) => task);
    const deliveryRules = converted.map(({ rule }) => rule);
    return {
        integratedCampaign: {
            sourceCampaigns: sources.map(source => source.campaignNumber),
            tasks,
            boundaryTasks: mergeBoundaryTasks(sources, tasks),
            notes: converted.flatMap(({ notes }) => notes)
        },
        projectType: (getPrimaryRule(deliveryRules)?.code ?? sources[0].projectType) as ProjectTypeCode,
        hierarchyType: sources[0].hierarchyType,
        ...campaign,
        deliveryRules,
        boundaries: mergeBoundaries(sources)
    };
}
