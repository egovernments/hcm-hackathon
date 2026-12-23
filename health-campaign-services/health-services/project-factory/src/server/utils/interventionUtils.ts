import { EpochMs, InterventionCode, ProductVariantId } from "../config/models/brandedTypes";
import { DeliveryRule, DeliveryRuleCycle, DoseCriterion, IntegratedTask, Intervention, InterventionCriterion } from "../config/models/integratedCampaign";

const BENEFICIARY_TYPES = ["INDIVIDUAL", "HOUSEHOLD"];
const OPERATOR = /(<=|>=|==|!=|=|<|>)/;
const NUMBER = /^-?\d+(\.\d+)?$/;
const OPERAND = /^-?[\w.]+$/;
const QUOTED = /^(?:'[^']*'|"[^"]*")$/;
const CONNECTOR = /(\s+(?:and|or)\s+|&&|\|\||[()])/i;
/** The console lower-cases attribute names, the field app's are case-sensitive. */
const APP_ATTRIBUTES = new Map(["age", "gender", "memberCount", "ageInMonths", "ageInYears", "isHead"].map(name => [name.toLowerCase(), name]));

interface HouseholdShare { perMembers: number; cap?: number }

/**
 * Finds the and/or the console wrote without spaces ("ageandage", "59and50"). A single word between two
 * range operators ("3<=age<11") is a chain, not a join, so there only an "and" counts.
 */
function splitJoinedOperand(operand: string, isRange: boolean): [string, string, string] | null {
    const splits = [...operand.matchAll(/and|or/gi)]
        .map((match): [string, string, string] => [operand.slice(0, match.index), match[0].toLowerCase(), operand.slice(match.index + match[0].length)])
        .filter(([left, , right]) => left !== "" && right !== "");
    return splits.find(([left, , right]) => left === right)
        ?? splits.find(([left]) => NUMBER.test(left))
        ?? splits.find(([, , right]) => APP_ATTRIBUTES.has(right.toLowerCase()))
        ?? splits.find(([, word]) => word === "and")
        ?? (isRange ? null : splits[0] ?? null);
}

function toAppOperand(operand: string, operatorBefore: string | undefined): string {
    if (QUOTED.test(operand)) return operand;
    if (!OPERAND.test(operand)) throw new Error(`"${operand}" is not a name or a number`);
    const isText = !NUMBER.test(operand) && !/^(true|false)$/i.test(operand);
    if (isText && operatorBefore && ["=", "==", "!="].includes(operatorBefore)) return `'${operand}'`;
    return APP_ATTRIBUTES.get(operand.toLowerCase()) ?? operand;
}

/** One comparison, or several the console joined without spaces. */
function toAppComparison(text: string): string {
    const parts = text.replace(/('[^']*'|"[^"]*")|\s+/g, (_, quoted?: string) => quoted ?? "").split(OPERATOR);
    if (parts.length < 3) throw new Error("it compares nothing");
    let result = toAppOperand(parts[0], undefined);
    for (let i = 1; i < parts.length; i += 2) {
        const [operator, operand, next] = [parts[i], parts[i + 1], parts[i + 2]];
        const isRange = /[<>]/.test(operator) && /[<>]/.test(next ?? "");
        const joined = next ? splitJoinedOperand(operand, isRange) : null;
        result += operator + (joined
            ? `${toAppOperand(joined[0], operator)} ${joined[1]} ${toAppOperand(joined[2], undefined)}`
            : toAppOperand(operand, operator));
    }
    // The app keeps isHead as 1 or 0
    return result.replace(/\b(isHead[=!]?=)(true|false)\b/gi, (_, left: string, value: string) => left + (value.toLowerCase() === "true" ? "1" : "0"));
}

/** Rewrites a console or MDMS condition ("3<=ageandage<=11") in the field app's grammar ("3<=age and age<=11"). */
export function toAppCondition(condition: string): string {
    if (condition.trim() === "") return "";
    if (/\w\(/.test(condition.replace(/\b(and|or)\(/gi, "$1 ("))) throw new Error("functions are not supported");
    let depth = 0;
    let isOperandNext = true;
    let result = "";
    for (const piece of ` ${condition} `.replace(/\b(and|or)(?=\()|(?<=\))(and|or)\b/gi, " $& ").split(CONNECTOR).filter(text => text.trim() !== "")) {
        const token = piece.trim();
        const isOpening = token === "(";
        const isConnector = /^(and|or|&&|\|\|)$/i.test(token);
        if (isOperandNext === (isConnector || token === ")")) throw new Error("its parts do not fit together");
        if (isOpening) depth += 1;
        if (token === ")") depth -= 1;
        if (depth < 0) throw new Error("its brackets do not match");
        isOperandNext = isConnector || isOpening;
        result += isConnector ? ` ${token} ` : isOpening || token === ")" ? token : toAppComparison(token);
    }
    if (depth !== 0) throw new Error("its brackets do not match");
    if (isOperandNext) throw new Error("it ends too early");
    return result;
}

/** Reads "one per N members, at most M", which is written as a formula by the console and as maxCount in MDMS. */
function readHouseholdShare(condition: string, rule: DeliveryRule): HouseholdShare | null {
    const text = condition.replace(/\s/g, "");
    const formula = /^(?:MIN\(CEIL\(memberCount\/(\d+)\),(\d+)\)|CEIL\(memberCount\/(\d+)\))$/i.exec(text);
    if (formula) return checkShare({ perMembers: Number(formula[1] ?? formula[3]), ...(formula[2] && { cap: Number(formula[2]) }) });
    if (!/maxCount/i.test(text)) return null;
    const cap = /^memberCount>=1andmaxCount<=(\d+)$/i.exec(text);
    const per = /per (\d+) household members/i.exec((rule.taskProcedure ?? []).join(" "));
    if (!cap || !per) throw new Error("it has a maximum, but not how many members share one item");
    return checkShare({ perMembers: Number(per[1]), cap: Number(cap[1]) });
}

function checkShare(share: HouseholdShare): HouseholdShare {
    if (share.perMembers < 1 || share.cap === 0) throw new Error("the members per item and the maximum must be at least 1");
    return share;
}

function toProducts(criterion: DoseCriterion): InterventionCriterion["ProductVariants"] {
    return (criterion.ProductVariants ?? [])
        .filter((product): product is typeof product & { productVariantId: ProductVariantId } => Boolean(product?.productVariantId))
        .map(product => ({ productVariantId: product.productVariantId, name: product.name || product.productVariantId, quantity: Number(product.quantity) || 1 }));
}

/** The app takes the first criterion that matches and has no maximum, so a maximum becomes a criterion of its own before the share. */
function toAppCriteria(criterion: DoseCriterion, rule: DeliveryRule): InterventionCriterion[] {
    const condition = criterion.condition ?? "";
    const ProductVariants = toProducts(criterion);
    if (ProductVariants.length === 0) return [];
    try {
        const share = readHouseholdShare(condition, rule);
        if (!share) return [{ condition: toAppCondition(condition), ProductVariants }];
        const { perMembers, cap } = share;
        const shared = { condition: "memberCount>=1", perMembers, ProductVariants };
        if (!cap) return [shared];
        const capped = ProductVariants.map(product => ({ ...product, quantity: product.quantity * cap }));
        return [{ condition: `memberCount>${perMembers * (cap - 1)}`, ProductVariants: capped }, shared];
    } catch (error: unknown) {
        throw new Error(`the field app cannot use the condition "${condition}": ${error instanceof Error ? error.message : String(error)}`);
    }
}

/** Whether a rule says what to give, rather than being a draft's empty shell. */
export function hasDoseCriteria(rule: DeliveryRule): boolean {
    return (rule.cycles ?? []).some(cycle => (cycle.deliveries?.[0]?.doseCriteria ?? []).some(criterion => toProducts(criterion).length > 0));
}

/**
 * What the field app delivers for one task. The app gives an intervention once per person or household,
 * so each round of a multi-round rule becomes its own intervention; rounds outside the task's dates are
 * left out. Only a round's first dose is carried, the app has no follow-up doses.
 */
export function toInterventions(task: IntegratedTask): Intervention[] {
    const { projectType: rule, code, name } = task;
    const beneficiaryType = rule.beneficiaryType ?? "";
    if (!BENEFICIARY_TYPES.includes(beneficiaryType)) throw new Error(`task ${code}: beneficiaryType must be ${BENEFICIARY_TYPES.join(" or ")}`);
    const cycles = rule.cycles ?? [];
    const isMultiRound = cycles.length > 1;
    if (isMultiRound && cycles.some(cycle => !cycle.startDate || !cycle.endDate)) throw new Error(`task ${code}: it has ${cycles.length} rounds, so each needs a startDate and an endDate`);
    return cycles.flatMap((cycle: DeliveryRuleCycle, index): Intervention[] => {
        const round = cycle.id ?? index + 1;
        const startDate = Math.max(task.startDate, isMultiRound ? Number(cycle.startDate) : task.startDate) as EpochMs;
        const endDate = Math.min(task.endDate, isMultiRound ? Number(cycle.endDate) : task.endDate) as EpochMs;
        const doseCriteria = readCriteria(task, cycle);
        if (startDate > endDate) return [];
        return [{
            code: (isMultiRound ? `${code}-C${round}` : code) as string as InterventionCode,
            name: isMultiRound ? `${name} ${round}/${cycles.length}` : name,
            beneficiaryType, startDate, endDate,
            ...(task.campaignNumber && { campaignNumber: task.campaignNumber }),
            doseCriteria
        }];
    });
}

function readCriteria(task: IntegratedTask, cycle: DeliveryRuleCycle): InterventionCriterion[] {
    const criteria = cycle.deliveries?.[0]?.doseCriteria ?? [];
    try {
        const converted = criteria.flatMap(criterion => toAppCriteria(criterion, task.projectType));
        if (converted.length === 0) throw new Error("its delivery rule does not say what to give");
        return converted;
    } catch (error: unknown) {
        throw new Error(`task ${task.code}: ${error instanceof Error ? error.message : String(error)}`);
    }
}
