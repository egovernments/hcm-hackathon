import { BoundaryCode, EpochMs, IntegratedTaskCode, ProductVariantId } from "../config/models/brandedTypes";
import { DeliveryRule, IntegratedCampaignConfig, IntegratedTask, integratedCampaignSchema } from "../config/models/integratedCampaign";
import { toInterventions } from "./interventionUtils";

interface CampaignInput {
    startDate?: number;
    endDate?: number;
    deliveryRules?: DeliveryRule[];
    additionalDetails?: { integratedCampaign?: unknown };
}
interface BoundaryInput { code: string; parent?: string | null }
interface TaskWindow { startDate?: EpochMs; endDate?: EpochMs }
interface ResolvedWindow { startDate: EpochMs; endDate: EpochMs }

/** Whether the campaign opted in to per-boundary tasks. Campaigns without the block behave exactly as before. */
export function isIntegratedCampaign(campaign: CampaignInput | undefined): boolean {
    return campaign?.additionalDetails?.integratedCampaign != null;
}

function parseConfig(campaign: CampaignInput): IntegratedCampaignConfig {
    const parsed = integratedCampaignSchema.safeParse(campaign.additionalDetails?.integratedCampaign);
    if (parsed.success) return parsed.data;
    const reasons = parsed.error.issues.map(issue => `${issue.path.join(".") || "integratedCampaign"}: ${issue.message}`);
    throw new Error(`integratedCampaign is not valid: ${reasons.join("; ")}`);
}

function duplicates(values: string[]): string[] {
    return [...new Set(values.filter((value, index) => values.indexOf(value) !== index))];
}

/** Boundary dates win over the task's dates, which win over the campaign's. */
function resolveWindow(campaign: CampaignInput, task: TaskWindow, override: TaskWindow): ResolvedWindow {
    return {
        startDate: (override.startDate ?? task.startDate ?? campaign.startDate) as EpochMs,
        endDate: (override.endDate ?? task.endDate ?? campaign.endDate) as EpochMs
    };
}

/** Why the field app could not deliver a task by its rule, or undefined when it can. */
function findRuleProblem(task: IntegratedTask): string | undefined {
    try {
        return toInterventions(task).length === 0 ? `task ${task.code}: no round falls within its dates` : undefined;
    } catch (error: unknown) {
        return error instanceof Error ? error.message : String(error);
    }
}

type TaskConfig = IntegratedCampaignConfig["tasks"][number];
interface ConfiguredTask { task: TaskConfig; rule: DeliveryRule }

function findWindowErrors(label: string, campaign: CampaignInput, { startDate, endDate }: ResolvedWindow): string[] {
    const errors: string[] = [];
    if (startDate > endDate) errors.push(`${label}: startDate is after endDate`);
    if (startDate < Number(campaign.startDate) || endDate > Number(campaign.endDate)) errors.push(`${label}: dates are outside the campaign dates`);
    return errors;
}

function findTaskErrors(campaign: CampaignInput, task: TaskConfig, rule: DeliveryRule | undefined): string[] {
    const window = resolveWindow(campaign, task, {});
    const problem = rule
        ? findRuleProblem({ code: task.code, name: task.name, ...window, projectType: rule })
        : `task ${task.code}: no deliveryRules entry with code ${task.projectType}`;
    return [...(problem ? [problem] : []), ...findWindowErrors(`task ${task.code}`, campaign, window)];
}

function findBoundaryErrors(campaign: CampaignInput, entry: IntegratedCampaignConfig["boundaryTasks"][number], tasks: TaskConfig[], configured: Map<IntegratedTaskCode, ConfiguredTask>): string[] {
    const errors = duplicates(entry.tasks.map(task => task.code)).map(code => `boundary ${entry.boundaryCode}: task ${code} is listed twice`);
    for (const override of entry.tasks) {
        const task = tasks.find(candidate => candidate.code === override.code);
        if (!task) errors.push(`boundary ${entry.boundaryCode}: task ${override.code} is not one of the campaign's tasks`);
        if (!task || !(override.startDate || override.endDate)) continue;
        const label = `boundary ${entry.boundaryCode}, task ${override.code}`;
        const window = resolveWindow(campaign, task, override);
        errors.push(...findWindowErrors(label, campaign, window));
        const rule = configured.get(override.code)?.rule;
        const isMultiRound = (rule?.cycles?.length ?? 0) > 1;
        if (rule && isMultiRound && findRuleProblem({ code: task.code, name: task.name, ...window, projectType: rule })) errors.push(`${label}: no round falls within its dates`);
    }
    return errors;
}

/** Each task with the delivery rule it names; tasks whose rule is missing are left out. */
function getConfiguredTasks(campaign: CampaignInput, config: IntegratedCampaignConfig): Map<IntegratedTaskCode, ConfiguredTask> {
    const ruleByCode = new Map((campaign.deliveryRules ?? []).map(rule => [rule?.code, rule]));
    return new Map(config.tasks.flatMap((task): [IntegratedTaskCode, ConfiguredTask][] => {
        const rule = ruleByCode.get(task.projectType);
        return rule ? [[task.code, { task, rule }]] : [];
    }));
}

/** Everything wrong with the integrated configuration that can be told without the boundary tree. */
export function findIntegratedCampaignErrors(campaign: CampaignInput): string[] {
    let config: IntegratedCampaignConfig;
    try {
        config = parseConfig(campaign);
    } catch (error: unknown) {
        return [error instanceof Error ? error.message : String(error)];
    }
    const configured = getConfiguredTasks(campaign, config);
    return [
        ...duplicates(config.tasks.map(task => task.code)).map(code => `task ${code} is configured twice`),
        ...duplicates(config.boundaryTasks.map(entry => entry.boundaryCode)).map(code => `boundary ${code} is configured twice`),
        ...config.tasks.flatMap(task => findTaskErrors(campaign, task, configured.get(task.code)?.rule)),
        ...config.boundaryTasks.flatMap(entry => findBoundaryErrors(campaign, entry, config.tasks, configured))
    ];
}

/** A single-round rule follows the task's dates, so apps that read only cycles see the same dates. */
function alignCycles(rule: DeliveryRule, startDate: EpochMs, endDate: EpochMs): DeliveryRule {
    if (rule.cycles?.length !== 1) return rule;
    return { ...rule, cycles: [{ ...rule.cycles[0], startDate, endDate }] };
}

/** Supervisor levels cover everything below them: every task once, over the widest dates. */
function mergeTasks(current: IntegratedTask[], added: IntegratedTask[]): IntegratedTask[] {
    const merged = new Map(current.map(task => [task.code, task]));
    for (const task of added) {
        const known = merged.get(task.code);
        const startDate = known ? Math.min(known.startDate, task.startDate) as EpochMs : task.startDate;
        const endDate = known ? Math.max(known.endDate, task.endDate) as EpochMs : task.endDate;
        merged.set(task.code, { ...task, startDate, endDate, projectType: alignCycles(task.projectType, startDate, endDate) });
    }
    return [...merged.values()];
}

type ParentMap = Map<BoundaryCode, BoundaryCode | null>;

function* parentsOf(code: BoundaryCode, parentOf: ParentMap): Generator<BoundaryCode> {
    const visited = new Set([code]);
    for (let parent = parentOf.get(code); parent; parent = parentOf.get(parent)) {
        if (visited.has(parent)) throw new Error(`Boundary ${parent} is its own parent`);
        visited.add(parent);
        yield parent;
    }
}

/** The tasks written for each boundary entry, with their final dates and in the campaign's order. */
function getOwnTasks(campaign: CampaignInput, config: IntegratedCampaignConfig): Map<BoundaryCode, IntegratedTask[]> {
    const configured = getConfiguredTasks(campaign, config);
    return new Map(config.boundaryTasks.map(entry => {
        const overrides = new Map(entry.tasks.map(override => [override.code, override]));
        const tasks = [...configured.values()].flatMap(({ task, rule }): IntegratedTask[] => {
            const override = overrides.get(task.code);
            if (!override) return [];
            const { startDate, endDate } = resolveWindow(campaign, task, override);
            const source = task.campaignNumber && { campaignNumber: task.campaignNumber };
            return [{ code: task.code, name: task.name, startDate, endDate, ...source, projectType: alignCycles(rule, startDate, endDate) }];
        });
        return [entry.boundaryCode, tasks];
    }));
}

/** For levels above the configured ones: everything delivered below them, in the campaign's order. */
function collectFromBelow(own: Map<BoundaryCode, IntegratedTask[]>, parentOf: ParentMap, config: IntegratedCampaignConfig): Map<BoundaryCode, IntegratedTask[]> {
    const order = new Map(config.tasks.map((task, index) => [task.code, index]));
    const fromBelow = new Map<BoundaryCode, IntegratedTask[]>();
    for (const [code, tasks] of own) {
        for (const parent of parentsOf(code, parentOf)) fromBelow.set(parent, mergeTasks(fromBelow.get(parent) ?? [], tasks));
    }
    for (const tasks of fromBelow.values()) tasks.sort((a, b) => (order.get(a.code) ?? 0) - (order.get(b.code) ?? 0));
    return fromBelow;
}

/**
 * Tasks for every boundary of the campaign. A boundary uses its own entry, else the nearest configured
 * parent's; a level above the configured ones gets the union of what is below it.
 * Throws when an entry names a boundary outside the campaign, or a lowest-level boundary ends up with no
 * task: delivering nothing, or everything, there would be a silent mistake in the field.
 */
export function resolveBoundaryTasks(campaign: CampaignInput, boundaries: BoundaryInput[]): Map<BoundaryCode, IntegratedTask[]> {
    const errors = findIntegratedCampaignErrors(campaign);
    if (errors.length > 0) throw new Error(`Integrated campaign configuration is not valid: ${errors.join("; ")}`);

    const config = parseConfig(campaign);
    const parentOf: ParentMap = new Map(boundaries.map(boundary => [boundary.code as BoundaryCode, (boundary.parent ?? null) as BoundaryCode | null]));
    const unknown = config.boundaryTasks.filter(entry => !parentOf.has(entry.boundaryCode)).map(entry => entry.boundaryCode);
    if (unknown.length > 0) throw new Error(`Integrated campaign tasks are configured for boundaries outside the campaign: ${unknown.join(", ")}`);

    const own = getOwnTasks(campaign, config);
    const fromBelow = collectFromBelow(own, parentOf, config);
    const resolved = new Map<BoundaryCode, IntegratedTask[]>();
    for (const code of parentOf.keys()) {
        const configured = [code, ...parentsOf(code, parentOf)].find(candidate => own.has(candidate));
        resolved.set(code, (configured && own.get(configured)) ?? fromBelow.get(code) ?? []);
    }

    const parents = new Set(parentOf.values());
    const uncovered = [...resolved].filter(([code, tasks]) => tasks.length === 0 && !parents.has(code)).map(([code]) => code);
    if (uncovered.length > 0) throw new Error(`Integrated campaign has no task configured for boundaries: ${uncovered.join(", ")}`);
    return resolved;
}

/** Product variants the given tasks deliver, so a boundary is only stocked with what it delivers. */
export function getProductVariantIds(tasks: IntegratedTask[]): ProductVariantId[] {
    const ids = tasks.flatMap(task => (task.projectType.resources ?? []).map(resource => resource.productVariantId));
    return [...new Set(ids.filter((id): id is ProductVariantId => Boolean(id)))];
}

/**
 * The rule that stands for the whole project. A project has one beneficiaryType: per-person tasks need
 * each person enrolled, while the field app saves a household task on the household head's enrolment.
 */
export function getPrimaryRule<T extends { beneficiaryType?: string }>(rules: T[]): T | undefined {
    return rules.find(rule => rule.beneficiaryType === "INDIVIDUAL") ?? rules[0];
}

/**
 * Adds a boundary's tasks to its project payload: `interventions` is what the field app delivers,
 * `integratedTasks` keeps each task's full rule. projectType keeps holding one full rule, so readers
 * that know nothing about integrated campaigns keep working.
 */
export function withIntegratedTasks<T extends { additionalDetails?: object }>(project: T, tasks: IntegratedTask[] | undefined): T {
    if (!tasks || tasks.length === 0) return project;
    const primary = getPrimaryRule(tasks.map(task => task.projectType)) ?? tasks[0].projectType;
    return {
        ...project,
        projectTypeId: primary.id,
        department: primary.group,
        additionalDetails: {
            ...project.additionalDetails,
            projectType: primary,
            interventions: tasks.flatMap(toInterventions),
            integratedTasks: tasks
        }
    };
}
