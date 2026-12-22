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
function resolveWindow(campaign: CampaignInput, task: TaskWindow, override: TaskWindow): { startDate: EpochMs; endDate: EpochMs } {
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

/** Everything wrong with the integrated configuration that can be told without the boundary tree. */
export function findIntegratedCampaignErrors(campaign: CampaignInput): string[] {
    let config: IntegratedCampaignConfig;
    try {
        config = parseConfig(campaign);
    } catch (error: unknown) {
        return [error instanceof Error ? error.message : String(error)];
    }
    const errors: string[] = [];
    const rules = campaign.deliveryRules ?? [];
    const taskByCode = new Map(config.tasks.map(task => [task.code, task]));

    duplicates(config.tasks.map(task => task.code)).forEach(code => errors.push(`task ${code} is configured twice`));
    duplicates(config.boundaryTasks.map(entry => entry.boundaryCode)).forEach(code => errors.push(`boundary ${code} is configured twice`));

    const usedRules = config.tasks.map(task => {
        const rule = rules.find(candidate => candidate?.code === task.projectType);
        if (!rule) errors.push(`task ${task.code}: no deliveryRules entry with code ${task.projectType}`);
        return rule;
    });
    config.tasks.forEach((task, index) => {
        const rule = usedRules[index];
        const problem = rule && findRuleProblem({ code: task.code, name: task.name, ...resolveWindow(campaign, task, {}), projectType: rule });
        if (problem) errors.push(problem);
    });

    const checkWindow = (label: string, { startDate, endDate }: { startDate: EpochMs; endDate: EpochMs }): void => {
        if (startDate > endDate) errors.push(`${label}: startDate is after endDate`);
        if (startDate < Number(campaign.startDate) || endDate > Number(campaign.endDate)) errors.push(`${label}: dates are outside the campaign dates`);
    };
    config.tasks.forEach(task => checkWindow(`task ${task.code}`, resolveWindow(campaign, task, {})));
    for (const entry of config.boundaryTasks) {
        duplicates(entry.tasks.map(task => task.code)).forEach(code => errors.push(`boundary ${entry.boundaryCode}: task ${code} is listed twice`));
        for (const override of entry.tasks) {
            const task = taskByCode.get(override.code);
            if (!task) errors.push(`boundary ${entry.boundaryCode}: task ${override.code} is not one of the campaign's tasks`);
            else if (override.startDate || override.endDate) {
                const label = `boundary ${entry.boundaryCode}, task ${override.code}`;
                const window = resolveWindow(campaign, task, override);
                const rule = usedRules[config.tasks.indexOf(task)];
                checkWindow(label, window);
                if (rule?.cycles && rule.cycles.length > 1 && findRuleProblem({ code: task.code, name: task.name, ...window, projectType: rule })) errors.push(`${label}: no round falls within its dates`);
            }
        }
    }
    return errors;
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
    const parentOf = new Map(boundaries.map(boundary => [boundary.code as BoundaryCode, (boundary.parent ?? null) as BoundaryCode | null]));
    const unknown = config.boundaryTasks.filter(entry => !parentOf.has(entry.boundaryCode)).map(entry => entry.boundaryCode);
    if (unknown.length > 0) throw new Error(`Integrated campaign tasks are configured for boundaries outside the campaign: ${unknown.join(", ")}`);

    const order = new Map<IntegratedTaskCode, number>(config.tasks.map((task, index) => [task.code, index]));
    const inOrder = (tasks: IntegratedTask[]): IntegratedTask[] => [...tasks].sort((a, b) => (order.get(a.code) ?? 0) - (order.get(b.code) ?? 0));

    const own = new Map<BoundaryCode, IntegratedTask[]>();
    for (const entry of config.boundaryTasks) {
        own.set(entry.boundaryCode, inOrder(entry.tasks.map(override => {
            const task = config.tasks.find(candidate => candidate.code === override.code)!;
            const rule = campaign.deliveryRules!.find(candidate => candidate.code === task.projectType)!;
            const { startDate, endDate } = resolveWindow(campaign, task, override);
            return {
                code: task.code, name: task.name, startDate, endDate,
                ...(task.campaignNumber && { campaignNumber: task.campaignNumber }),
                projectType: alignCycles(rule, startDate, endDate)
            };
        })));
    }

    const fromBelow = new Map<BoundaryCode, IntegratedTask[]>();
    for (const [code, tasks] of own) {
        for (let parent = parentOf.get(code) ?? null; parent; parent = parentOf.get(parent) ?? null) {
            fromBelow.set(parent, mergeTasks(fromBelow.get(parent) ?? [], tasks));
        }
    }

    const resolved = new Map<BoundaryCode, IntegratedTask[]>();
    for (const code of parentOf.keys()) {
        let configured: BoundaryCode | null = code;
        while (configured && !own.has(configured)) configured = parentOf.get(configured) ?? null;
        resolved.set(code, configured ? own.get(configured)! : inOrder(fromBelow.get(code) ?? []));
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
