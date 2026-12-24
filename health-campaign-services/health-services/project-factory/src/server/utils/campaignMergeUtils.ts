import { omit } from "lodash";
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
    if (hierarchies.length > 1) errors.push(`the campaigns use different boundary hierarchies: ${hierarchies.join(", ")}; name the same villages in integratedCampaign.villages to merge them`);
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

/** Boundaries a source covers with everything below them: flagged includeAllChildren, or below one that is. */
function findFullyCovered(source: SourceCampaign): Set<BoundaryCode> {
    const byCode = new Map((source.boundaries ?? []).map(boundary => [boundary.code, boundary]));
    const covered = new Map<BoundaryCode, boolean>();
    const isCovered = (code: BoundaryCode | null | undefined): boolean => {
        const boundary = code ? byCode.get(code) : undefined;
        if (!boundary) return false;
        const known = covered.get(boundary.code);
        if (known !== undefined) return known;
        covered.set(boundary.code, false);
        const result = Boolean(boundary.includeAllChildren) || isCovered(boundary.parent);
        covered.set(boundary.code, result);
        return result;
    };
    return new Set([...byCode.keys()].filter(isCovered));
}

interface BoundaryCoverage { boundary: CampaignBoundary; sources: number[]; isFull: boolean }

/** Which sources selected each boundary, and whether all of those cover everything below it. */
function getCoverage(sources: SourceCampaign[]): Map<BoundaryCode, BoundaryCoverage> {
    const coverage = new Map<BoundaryCode, BoundaryCoverage>();
    sources.forEach((source, index) => {
        const fullyCovered = findFullyCovered(source);
        for (const boundary of source.boundaries ?? []) {
            const known = coverage.get(boundary.code) ?? { boundary, sources: [], isFull: true };
            known.sources.push(index);
            known.isFull = known.isFull && fullyCovered.has(boundary.code);
            coverage.set(boundary.code, known);
        }
    });
    return coverage;
}

/**
 * Whether the children behind includeAllChildren must be listed: only when one source covers everything
 * below a boundary that another source selected without that, because the children then differ.
 */
export function needsChildBoundaries(sources: SourceCampaign[]): boolean {
    const fullyCovered = sources.map(findFullyCovered);
    return [...getCoverage(sources)].some(([code, { sources: covering, isFull }]) => !isFull && covering.some(index => fullyCovered[index].has(code)));
}

/**
 * Every selected boundary once. Below one that all its campaigns cover fully, includeAllChildren stands for the children.
 * insertedAfter is dropped because boundaries marked with it are not saved with a campaign.
 */
function mergeBoundaries(coverage: Map<BoundaryCode, BoundaryCoverage>): CampaignBoundary[] {
    return [...coverage.values()]
        .filter(entry => !isCoveredByParent(entry, coverage))
        .map(({ boundary, isFull }) => ({ ...omit(boundary, "insertedAfter"), code: boundary.code, includeAllChildren: isFull }));
}

/** Below a boundary that all its campaigns cover fully, children inherit, even those only one campaign lists by name. */
function isCoveredByParent({ boundary }: BoundaryCoverage, coverage: Map<BoundaryCode, BoundaryCoverage>): boolean {
    return Boolean(boundary.parent && coverage.get(boundary.parent)?.isFull);
}

/** A boundary delivers the tasks of exactly the campaigns that selected it; written only where that differs from its parent. */
function mergeBoundaryTasks(coverage: Map<BoundaryCode, BoundaryCoverage>, tasks: MergedTask[]): IntegratedCampaignConfig["boundaryTasks"] {
    return [...coverage.values()]
        .filter(entry => !isCoveredByParent(entry, coverage))
        .filter(({ boundary, sources }) => !boundary.parent || coverage.get(boundary.parent)?.sources.join() !== sources.join())
        .map(({ boundary, sources }) => ({ boundaryCode: boundary.code, tasks: sources.map(index => ({ code: tasks[index].code })) }));
}

/**
 * Turns separate campaigns into one integrated campaign: the same configuration someone would write by
 * hand, so everything after it (validation, projects, product mapping) is the ordinary per-boundary flow.
 * When needsChildBoundaries says so, the sources must list the children behind includeAllChildren.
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
    const coverage = getCoverage(sources);
    return {
        integratedCampaign: {
            sourceCampaigns: sources.map(source => source.campaignNumber),
            tasks,
            boundaryTasks: mergeBoundaryTasks(coverage, tasks),
            ...(request.villages && { villages: request.villages }),
            notes: converted.flatMap(({ notes }) => notes)
        },
        projectType: (getPrimaryRule(deliveryRules)?.code ?? sources[0].projectType) as ProjectTypeCode,
        hierarchyType: sources[0].hierarchyType,
        ...campaign,
        deliveryRules,
        boundaries: mergeBoundaries(coverage)
    };
}
