import { campaignMergeSchema } from '../config/models/integratedCampaign';
import { indexHierarchy, moveToHierarchy, needsVillages, noteWeakMatches, readSameVillages } from '../utils/similarVillageUtils';

const node = (code: string, boundaryType: string, ...children: any[]) => ({ code, boundaryType, children });
const tree = indexHierarchy([node('ADM', 'STATE',
    node('A_WARD_1', 'WARD', node('A01', 'VILLAGE'), node('A02', 'VILLAGE')),
    node('A_WARD_2', 'WARD', node('A03', 'VILLAGE')),
)]);
const village = (boundaryCode: string, code: string, confidence = 1, hierarchyType = 'HEALTH') => ({ boundaryCode, similarVillage: [{ hierarchyType, boundaryCode: code, confidence }] });
const readAll = (...villages: any[]) => readSameVillages(villages as any, 'HEALTH' as any, tree);
const read = (...villages: any[]) => readAll(...villages).same;
const source = (...boundaries: any[]): any => ({ campaignNumber: 'CMP-N', projectType: 'NETS', hierarchyType: 'HEALTH', boundaries });
const health = (extra: any = {}) => [{ code: 'HLT', type: 'STATE' }, { code: 'H_AREA', type: 'HEALTH_AREA', parent: 'HLT', ...extra }];
const move = (from: any, same: any) => moveToHierarchy(from, 'ADMIN' as any, same, tree);
const covered = (moved: any) => Object.fromEntries(moved.boundaries.map((b: any) => [b.code, b.includeAllChildren]));

describe('readSameVillages', () => {
    it('reads the villages of the asked hierarchy only', () => {
        const same = read(village('A01', 'H01'), village('A02', 'S02', 1, 'SCHOOLS'));
        expect([...same]).toEqual([['H01', 'A01']]);
    });
    it('reads a pair under 0.8 like any other, and returns it as weak', () => {
        expect(readAll(village('A01', 'H01', 0.8))).toEqual({ same: new Map([['H01', 'A01']]), weak: [] });
        const { same, weak } = readAll(village('A01', 'H01', 0.79), village('A02', 'H02', 0), village('A03', 'S03', 0.1, 'SCHOOLS'));
        expect([...same]).toEqual([['H01', 'A01'], ['H02', 'A02']]);
        expect(weak).toEqual([
            { boundaryCode: 'A01', similarBoundaryCode: 'H01', hierarchyType: 'HEALTH', confidence: 0.79 },
            { boundaryCode: 'A02', similarBoundaryCode: 'H02', hierarchyType: 'HEALTH', confidence: 0 },
        ]);
    });
    it('still refuses a weak pair that is matched twice', () =>
        expect(() => read(village('A01', 'H01', 0.3), village('A02', 'H01', 0.3))).toThrow(/already matched/));
    it('refuses a village that is matched twice, on either side, or is not in the hierarchy', () => {
        expect(() => read(village('A01', 'H01'), village('A02', 'H01'))).toThrow(/already matched/);
        expect(() => read(village('A01', 'H01'), village('A01', 'H02'))).toThrow(/already matched/);
        expect(() => read(village('NOWHERE', 'H01'))).toThrow(/NOWHERE is not in the merged/);
    });
});

describe('noteWeakMatches', () => {
    const selected = [{ code: 'H01', type: 'VILLAGE', parent: 'H_AREA' }, { code: 'H02', type: 'VILLAGE', parent: 'H_AREA' }];

    it('writes one line for each weak pair the source was moved by', () => {
        const pairs = readAll(village('A01', 'H01', 0.68), village('A02', 'H02', 0.9), village('A03', 'H03', 0.4));
        expect(noteWeakMatches(source(...health(), ...selected), pairs)).toEqual(['CMP-N: H01 (HEALTH) is merged into A01 on a match of 0.68, under 0.8']);
    });
    it('writes nothing when every pair used is sure', () =>
        expect(noteWeakMatches(source(...health(), ...selected), readAll(village('A01', 'H01'), village('A02', 'H02', 0.8)))).toEqual([]));
});

describe('moveToHierarchy', () => {
    const villages = [{ code: 'H01', type: 'VILLAGE', parent: 'H_AREA' }, { code: 'H02', type: 'VILLAGE', parent: 'H_AREA' }];

    it('replaces each village with the one it is the same as, under that one\'s own parents', () => {
        const moved = move(source(...health(), ...villages), read(village('A01', 'H01'), village('A03', 'H02')));
        expect(moved.hierarchyType).toBe('ADMIN');
        expect(moved.boundaries).toEqual([
            { code: 'ADM', type: 'STATE', includeAllChildren: false },
            { code: 'A_WARD_1', type: 'WARD', parent: 'ADM', includeAllChildren: false },
            { code: 'A01', type: 'VILLAGE', parent: 'A_WARD_1', includeAllChildren: false },
            { code: 'A_WARD_2', type: 'WARD', parent: 'ADM', includeAllChildren: false },
            { code: 'A03', type: 'VILLAGE', parent: 'A_WARD_2', includeAllChildren: false },
        ]);
    });
    it('matches a fully covered place at its own level, without its villages', () => {
        const from = source(...health({ includeAllChildren: true }), ...villages);
        const same = read(village('A_WARD_1', 'H_AREA', 0.9));
        expect(needsVillages(from, same)).toBe(false);
        expect(covered(move(from, same))).toEqual({ ADM: false, A_WARD_1: true });
    });
    it('does not match a partly covered place at its own level', () => {
        const same = read(village('A_WARD_1', 'H_AREA', 0.9), village('A03', 'H01'));
        expect(() => move(source(...health(), ...villages), same)).toThrow(/1 of the places CMP-N covers in HEALTH .* ADMIN: H02/);
    });
    it('needs the villages of a fully covered place that is not matched itself', () =>
        expect(needsVillages(source(...health({ includeAllChildren: true })), read(village('A01', 'H01')))).toBe(true));
    it('names the first few villages without a match, and how many more', () => {
        const many = Array.from({ length: 7 }, (_, i) => ({ code: `X${i}`, parent: 'H_AREA' }));
        expect(() => move(source(...health(), ...many), read(village('A01', 'H01')))).toThrow(/X0, X1, X2, X3, X4 and 2 more/);
    });
});

it('refuses a village entry without a confidence', () => {
    const block = (similar: any) => ({ sourceCampaigns: ['CMP-P', 'CMP-N'], villages: [{ boundaryCode: 'A01', similarVillage: similar }] });
    expect(campaignMergeSchema.safeParse(block([{ hierarchyType: 'HEALTH', boundaryCode: 'H01', confidence: 1 }])).success).toBe(true);
    expect(campaignMergeSchema.safeParse(block([{ hierarchyType: 'HEALTH', boundaryCode: 'H01' }])).success).toBe(false);
    expect(campaignMergeSchema.safeParse(block([])).success).toBe(false);
});
