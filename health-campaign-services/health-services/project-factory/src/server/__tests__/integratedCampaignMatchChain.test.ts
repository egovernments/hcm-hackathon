/**
 * The handover from boundary-crosswalk to this service: the `villages` block its /match answers for the made-up
 * tenant three-maps is used, unchanged, to merge campaigns planned on three different hierarchies.
 * The block is a file boundary-crosswalk writes and checks against its own answer (tests/test_match_fixture.py);
 * the ADMIN hierarchy is that tenant's seed. Nothing here is copied by hand from either.
 */
jest.mock('../utils/logger', () => ({ logger: { info: jest.fn(), error: jest.fn(), warn: jest.fn(), debug: jest.fn() }, getFormattedStringForDebug: jest.fn() }));
jest.mock('../utils/redisUtils', () => ({ redis: { get: jest.fn(), set: jest.fn(), del: jest.fn(), expire: jest.fn() }, checkRedisConnection: jest.fn().mockResolvedValue(false) }));
jest.mock('../api/coreApis', () => ({ searchMDMSDataViaV2Api: jest.fn(), searchBoundaryRelationshipData: jest.fn() }));
jest.mock('../utils/campaignUtils', () => ({ searchProjectCampaignResourcData: jest.fn() }));
jest.mock('../utils/onGoingCampaignUpdateUtils', () => ({ getAllBoundariesFromCampaign: jest.fn() }));

import { readFileSync } from 'fs';
import { resolve } from 'path';
import { campaignMergeSchema } from '../config/models/integratedCampaign';
import { mergeSourceCampaigns } from '../service/integratedCampaignService';
import { searchBoundaryRelationshipData } from '../api/coreApis';
import { searchProjectCampaignResourcData } from '../utils/campaignUtils';
import { findIntegratedCampaignErrors, resolveBoundaryTasks } from '../utils/integratedCampaignUtils';

const crosswalk = resolve(__dirname, '../../../../../../boundary-crosswalk');
const read = (path: string) => JSON.parse(readFileSync(resolve(crosswalk, path), 'utf8'));
const villages: any[] = read('fixtures/match-three-maps-villages.json');
const adminTree = read('seed-villages/three-maps/relationships-ADMIN.json');

const searchMock = jest.mocked(searchProjectCampaignResourcData);
const treeMock = jest.mocked(searchBoundaryRelationshipData);

const rule = (code: string, beneficiaryType: string) => ({
    id: `id-${code}`, code, beneficiaryType, resources: [{ productVariantId: `P-${code}` }],
    cycles: [{ id: 1, startDate: 100, endDate: 200, deliveries: [{ doseCriteria: [{ condition: '0<=ageandage<=59', ProductVariants: [{ productVariantId: `P-${code}`, name: code, quantity: 1 }] }] }] }],
});
const source = (campaignNumber: string, projectType: string, hierarchyType: string, beneficiaryType: string, boundaries: any[]): any => ({
    campaignNumber, projectType, hierarchyType, status: 'created', startDate: 100, endDate: 200, deliveryRules: [rule(projectType, beneficiaryType)], boundaries,
});
const below = (parent: string, ...codes: string[]) => codes.map(code => ({ code, type: 'VILLAGE', parent }));
const admin = (...villageCodes: string[]) => [
    { code: 'ADM', type: 'STATE' }, { code: 'A_DISTRICT', type: 'DISTRICT', parent: 'ADM' }, { code: 'A_WARD_1', type: 'WARD', parent: 'A_DISTRICT' },
    ...below('A_WARD_1', ...villageCodes),
];
const health = (...extra: any[]) => [
    { code: 'HLT', type: 'STATE' }, { code: 'H_ZONE', type: 'HEALTH_ZONE', parent: 'HLT' },
    { code: 'H_AREA_1', type: 'HEALTH_AREA', parent: 'H_ZONE' }, ...below('H_AREA_1', 'H01', 'H02', 'H04'),
    { code: 'H_AREA_2', type: 'HEALTH_AREA', parent: 'H_ZONE' }, ...below('H_AREA_2', 'H03'), ...extra,
];
const census = (...villageCodes: string[]) => [{ code: 'CEN', type: 'STATE' }, { code: 'C_BLOCK', type: 'BLOCK', parent: 'CEN' }, ...below('C_BLOCK', ...villageCodes)];

let campaigns: Record<string, any>;
beforeEach(() => {
    campaigns = {
        'CMP-P': source('CMP-P', 'POLIO', 'ADMIN', 'INDIVIDUAL', admin('A01', 'A02', 'A03')),
        'CMP-N': source('CMP-N', 'NETS', 'HEALTH', 'HOUSEHOLD', health()),
        'CMP-V': source('CMP-V', 'VITA', 'CENSUS', 'INDIVIDUAL', census('C01', 'C02', 'C05', 'C04N')),
    };
    searchMock.mockImplementation(async ({ campaignNumber }: any) => ({ responseData: campaigns[campaignNumber] ? [campaigns[campaignNumber]] : [], totalCount: 1 }) as any);
    treeMock.mockResolvedValue(adminTree as any);
});
afterEach(() => jest.clearAllMocks());

const block = () => ({ sourceCampaigns: ['CMP-P', 'CMP-N', 'CMP-V'], villages });
const merge = async () => {
    const CampaignDetails: any = { tenantId: 'three-maps', additionalDetails: { integratedCampaign: block() } };
    await mergeSourceCampaigns({ body: { RequestInfo: { userInfo: { tenantId: 'three-maps' } }, CampaignDetails } } as any);
    return CampaignDetails;
};
const failure = async () => merge().then(() => 'merged', error => error.description);
const tasksOf = (merged: any) => Object.fromEntries([...resolveBoundaryTasks(merged, merged.boundaries)].map(([code, tasks]) => [code, tasks.map(task => task.code).join('+')]));
const weakNotes = (merged: any): string[] => merged.additionalDetails.integratedCampaign.notes.filter((note: string) => note.includes('on a match of'));
const adminCodes = (nodes: any[]): string[] => nodes.flatMap(node => [node.code, ...adminCodes(node.children ?? [])]);

describe('the villages block of /match, used to merge campaigns of three hierarchies', () => {
    it('is accepted as it is, and has entries for more than one hierarchy on one village', () => {
        expect(campaignMergeSchema.safeParse(block()).success).toBe(true);
        expect(villages.find(entry => entry.boundaryCode === 'A04').similarVillage.map((v: any) => v.hierarchyType)).toEqual(['HEALTH', 'CENSUS']);
    });

    it('moves every source to ADMIN and gives each village the tasks of the campaigns that cover it', async () => {
        const merged = await merge();
        expect(treeMock).toHaveBeenCalledWith('three-maps', 'ADMIN', true, true, false, undefined, expect.anything());
        expect(merged.hierarchyType).toBe('ADMIN');
        expect(findIntegratedCampaignErrors(merged)).toEqual([]);
        const known = new Set(adminCodes(adminTree.TenantBoundary[0].boundary));
        expect(merged.boundaries.map((b: any) => b.code).filter((code: string) => !known.has(code))).toEqual([]);
        expect(tasksOf(merged)).toEqual({
            ADM: 'POLIO+NETS+VITA', A_DISTRICT: 'POLIO+NETS+VITA',
            A_WARD_1: 'POLIO+NETS+VITA', A01: 'POLIO+NETS+VITA', A02: 'POLIO+NETS+VITA', A03: 'POLIO+NETS',
            A_WARD_2: 'NETS+VITA', A04: 'NETS+VITA', A05: 'VITA',
        });
        expect(merged.additionalDetails.integratedCampaign.tasks.map((task: any) => [task.code, task.campaignNumber])).toEqual([['POLIO', 'CMP-P'], ['NETS', 'CMP-N'], ['VITA', 'CMP-V']]);
    });

    it('notes each weak pair a source was moved by, and none at 0.8 or above', async () => {
        expect(weakNotes(await merge())).toEqual([
            'CMP-N: H03 (HEALTH) is merged into A03 on a match of 0.6833, under 0.8',
            'CMP-V: C04N (CENSUS) is merged into A04 on a match of 0.4756, under 0.8',
        ]);
        campaigns['CMP-N'].boundaries = health().filter(boundary => boundary.code !== 'H03' && boundary.code !== 'H_AREA_2');
        campaigns['CMP-V'].boundaries = census('C01', 'C02', 'C05');
        expect(weakNotes(await merge())).toEqual([]);
    });

    it('stores the block without `band`, which this service does not read', async () => {
        const stored = (await merge()).additionalDetails.integratedCampaign.villages;
        const read = ({ hierarchyType, boundaryCode, confidence }: any) => ({ hierarchyType, boundaryCode, confidence });
        expect(villages.every(entry => entry.similarVillage.every((village: any) => 'band' in village))).toBe(true);
        expect(stored).toEqual(villages.map(entry => ({ boundaryCode: entry.boundaryCode, similarVillage: entry.similarVillage.map(read) })));
    });

    describe('a village that is one place on ADMIN and two on CENSUS (A04, C04N and C04S)', () => {
        // /match pairs A04 weakly with both halves and lists only the better one, C04N, in `villages`.
        it('merges a campaign that covers only the listed half, on a weak match', async () => {
            campaigns['CMP-V'].boundaries = census('C04N');
            const merged = await merge();
            expect(tasksOf(merged).A04).toBe('NETS+VITA');
            expect(weakNotes(merged)).toContain('CMP-V: C04N (CENSUS) is merged into A04 on a match of 0.4756, under 0.8');
        });
        it('refuses a campaign that covers only the other half', async () => {
            campaigns['CMP-V'].boundaries = census('C04S');
            expect(await failure()).toMatch(/1 of the places CMP-V covers in CENSUS have no similar village in ADMIN: C04S/);
        });
        it('refuses a campaign that covers both halves, for the half that is not listed', async () => {
            campaigns['CMP-V'].boundaries = census('C04N', 'C04S');
            expect(await failure()).toMatch(/1 of the places CMP-V covers in CENSUS have no similar village in ADMIN: C04S/);
        });
    });

    it('refuses a source that covers a village with no partner at all', async () => {
        campaigns['CMP-N'].boundaries = health(...below('H_AREA_2', 'H06'));
        expect(await failure()).toMatch(/1 of the places CMP-N covers in HEALTH have no similar village in ADMIN: H06/);
    });

    it.each([['C09', 'unmatched: its area overlaps nothing'], ['C07', 'a point: measured by distance only']])('refuses a source that covers %s, which /match left out as %s', async (code) => {
        campaigns['CMP-V'].boundaries = census('C01', code);
        expect(await failure()).toMatch(new RegExp(`1 of the places CMP-V covers in CENSUS have no similar village in ADMIN: ${code}`));
    });
});
