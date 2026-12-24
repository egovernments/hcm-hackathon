import { BoundaryCode, HierarchyType } from "../config/models/brandedTypes";
import { CampaignBoundary, SourceCampaign, VillageMapping } from "../config/models/integratedCampaign";

/** From this confidence on, two villages of different hierarchies are surely the same place. Below it they are still merged, and noted. */
export const SAME_VILLAGE_CONFIDENCE = 0.8;
const LISTED_IN_ERRORS = 5;

interface RelationshipNode { code: string; boundaryType?: string; children?: RelationshipNode[] | null }
/** Each boundary of the merged campaign's hierarchy, with its level and parent. */
export type HierarchyTree = Map<BoundaryCode, { type?: string; parent: BoundaryCode | null }>;
/** Code in a source's hierarchy → the same place in the merged campaign's hierarchy. */
export type SameVillages = Map<BoundaryCode, BoundaryCode>;
/** A pair named as the same village with a confidence under SAME_VILLAGE_CONFIDENCE. */
export interface WeakMatch { boundaryCode: BoundaryCode; similarBoundaryCode: BoundaryCode; hierarchyType: HierarchyType; confidence: number }
export interface VillagesRead { same: SameVillages; weak: WeakMatch[] }

export function indexHierarchy(roots: RelationshipNode[]): HierarchyTree {
    const tree: HierarchyTree = new Map();
    const pending = roots.map(node => ({ node, parent: null as BoundaryCode | null }));
    for (let next = pending.pop(); next; next = pending.pop()) {
        const code = next.node.code as BoundaryCode;
        if (tree.has(code)) continue;
        tree.set(code, { type: next.node.boundaryType, parent: next.parent });
        for (const child of [...(next.node.children ?? [])].reverse()) pending.push({ node: child, parent: code });
    }
    return tree;
}

function listCodes(codes: string[]): string {
    const more = codes.length - LISTED_IN_ERRORS;
    return codes.slice(0, LISTED_IN_ERRORS).join(", ") + (more > 0 ? ` and ${more} more` : "");
}

/**
 * The places of one other hierarchy named in similarVillage. Throws where a pair is not one to one. A pair
 * under SAME_VILLAGE_CONFIDENCE is read like any other and also returned in `weak`, for the caller to record.
 */
export function readSameVillages(villages: VillageMapping[], hierarchyType: HierarchyType, tree: HierarchyTree): VillagesRead {
    const same: SameVillages = new Map();
    const weak: WeakMatch[] = [];
    const used = new Set<BoundaryCode>();
    for (const { boundaryCode, similarVillage } of villages) {
        for (const similar of similarVillage.filter(village => village.hierarchyType === hierarchyType)) {
            const pair = `${similar.boundaryCode} (${hierarchyType}) and ${boundaryCode}`;
            if (!tree.has(boundaryCode)) throw new Error(`the village ${boundaryCode} is not in the merged campaign's hierarchy`);
            if (used.has(boundaryCode) || same.has(similar.boundaryCode)) throw new Error(`${pair}: one of them is already matched to another village`);
            used.add(boundaryCode);
            same.set(similar.boundaryCode, boundaryCode);
            if (similar.confidence < SAME_VILLAGE_CONFIDENCE) weak.push({ boundaryCode, similarBoundaryCode: similar.boundaryCode, hierarchyType, confidence: similar.confidence });
        }
    }
    return { same, weak };
}

interface SelectedPlaces { matched: Map<BoundaryCode, boolean>; unmatched: CampaignBoundary[] }

/**
 * The matched places that stand for everything a source selected. A place it covers fully can be matched at
 * its own level; otherwise its lowest selected boundaries are.
 */
function matchSelection(boundaries: CampaignBoundary[], same: SameVillages): SelectedPlaces {
    const byCode = new Map(boundaries.map(boundary => [boundary.code, boundary]));
    const parents = new Set(boundaries.map(boundary => boundary.parent));
    const isMatchedWhole = (boundary?: CampaignBoundary) => Boolean(boundary?.includeAllChildren && same.has(boundary.code));
    const isBelowMatched = (boundary: CampaignBoundary) => {
        const seen = new Set<BoundaryCode>();
        for (let parent = boundary.parent; parent && !seen.has(parent); parent = byCode.get(parent)?.parent) {
            if (isMatchedWhole(byCode.get(parent))) return true;
            seen.add(parent);
        }
        return false;
    };
    const matched = new Map<BoundaryCode, boolean>();
    const unmatched: CampaignBoundary[] = [];
    for (const boundary of boundaries) {
        if (isBelowMatched(boundary) || (parents.has(boundary.code) && !isMatchedWhole(boundary))) continue;
        const target = same.get(boundary.code);
        if (target) matched.set(target, Boolean(boundary.includeAllChildren || boundary.insertedAfter));
        else unmatched.push(boundary);
    }
    return { matched, unmatched };
}

/** Whether the villages behind includeAllChildren have to be listed before the source can be moved. */
export function needsVillages(source: SourceCampaign, same: SameVillages): boolean {
    return matchSelection(source.boundaries ?? [], same).unmatched.some(boundary => boundary.includeAllChildren);
}

/** One line per weak pair the source was moved by; a weak pair for a place it does not cover is left out. */
export function noteWeakMatches(source: SourceCampaign, { same, weak }: VillagesRead): string[] {
    const { matched } = matchSelection(source.boundaries ?? [], same);
    return weak
        .filter(pair => matched.has(pair.boundaryCode))
        .map(pair => `${source.campaignNumber}: ${pair.similarBoundaryCode} (${pair.hierarchyType}) is merged into ${pair.boundaryCode} on a match of ${pair.confidence}, under ${SAME_VILLAGE_CONFIDENCE}`);
}

/**
 * The same campaign as if it had been planned in the merged campaign's hierarchy: each selected village is
 * replaced by the one it is the same as, with that one's parents. A village without a match is an error,
 * because leaving it out would drop its deliveries without anyone noticing.
 */
export function moveToHierarchy(source: SourceCampaign, hierarchyType: HierarchyType, same: SameVillages, tree: HierarchyTree): SourceCampaign {
    const { matched, unmatched } = matchSelection(source.boundaries ?? [], same);
    if (unmatched.length > 0) throw new Error(`${unmatched.length} of the places ${source.campaignNumber} covers in ${source.hierarchyType} have no similar village in ${hierarchyType}: ${listCodes(unmatched.map(boundary => boundary.code))}`);
    const withChildren = new Set([...tree.values()].map(({ parent }) => parent));
    const covered = new Map([...matched].map(([code, isWhole]) => [code, isWhole && withChildren.has(code)]));
    for (const code of matched.keys()) {
        for (let parent = tree.get(code)?.parent; parent && !covered.has(parent); parent = tree.get(parent)?.parent) covered.set(parent, false);
    }
    // Tree order, so a parent always comes before its children
    const boundaries = [...tree].filter(([code]) => covered.has(code)).map(([code, { type, parent }]) => ({ code, type, ...(parent && { parent }), includeAllChildren: covered.get(code) }));
    return { ...source, hierarchyType, boundaries };
}
