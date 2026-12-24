jest.mock('../utils/logger', () => ({ logger: { info: jest.fn(), error: jest.fn(), warn: jest.fn(), debug: jest.fn() }, getFormattedStringForDebug: jest.fn() }));
jest.mock('../utils/redisUtils', () => ({ redis: { get: jest.fn(), set: jest.fn(), del: jest.fn(), expire: jest.fn() }, checkRedisConnection: jest.fn().mockResolvedValue(false) }));
jest.mock('../api/coreApis', () => ({ searchMDMSDataViaV2Api: jest.fn(), searchBoundaryRelationshipData: jest.fn() }));
jest.mock('../utils/campaignUtils', () => ({ searchProjectCampaignResourcData: jest.fn() }));
jest.mock('../utils/onGoingCampaignUpdateUtils', () => ({ getAllBoundariesFromCampaign: jest.fn() }));

import { mergeSourceCampaigns } from '../service/integratedCampaignService';
import { searchBoundaryRelationshipData, searchMDMSDataViaV2Api } from '../api/coreApis';
import { searchProjectCampaignResourcData } from '../utils/campaignUtils';
import { getAllBoundariesFromCampaign } from '../utils/onGoingCampaignUpdateUtils';
import { findIntegratedCampaignErrors, resolveBoundaryTasks } from '../utils/integratedCampaignUtils';

const searchMock = jest.mocked(searchProjectCampaignResourcData);
const mdmsMock = jest.mocked(searchMDMSDataViaV2Api);
const treeMock = jest.mocked(searchBoundaryRelationshipData);
const expandMock = jest.mocked(getAllBoundariesFromCampaign);

const rule = (code: string, beneficiaryType: string, condition: string, cycles: [number, number][]) => ({
    id: `id-${code}`, code, beneficiaryType, resources: [{ productVariantId: `P-${code}` }],
    cycles: cycles.map(([startDate, endDate], i) => ({ id: i + 1, startDate, endDate, deliveries: [{ doseCriteria: [{ condition, ProductVariants: [{ productVariantId: `P-${code}`, name: code, quantity: 1 }] }] }] })),
});
const tree = (...leaves: string[]) => [{ code: 'ROOT', type: 'State' }, ...leaves.map(code => ({ code, type: 'Ward', parent: 'ROOT' }))];
const polio = (): any => ({
    campaignNumber: 'CMP-P', projectType: 'POLIO', hierarchyType: 'ADMIN', status: 'created', startDate: 100, endDate: 200,
    deliveryRules: [rule('POLIO', 'INDIVIDUAL', '0<=ageandage<=59', [[100, 190]])], boundaries: tree('A', 'B'),
});
const nets = (): any => ({
    campaignNumber: 'CMP-N', projectType: 'NETS', hierarchyType: 'ADMIN', status: 'drafted', startDate: 150, endDate: 300,
    deliveryRules: [{ code: 'NETS', cycles: [], resources: [] }], boundaries: tree('B', 'C'),
});

let campaigns: Record<string, any>;
beforeEach(() => {
    campaigns = { 'CMP-P': polio(), 'CMP-N': nets() };
    searchMock.mockImplementation(async ({ campaignNumber }: any) => ({ responseData: campaigns[campaignNumber] ? [campaigns[campaignNumber]] : [], totalCount: 1 }) as any);
    const template = { ...rule('NETS', 'HOUSEHOLD', 'MIN(CEIL(memberCount/2),3)', [[1, 2]]), resources: [] };
    mdmsMock.mockResolvedValue({ mdms: [{ data: template }] } as any);
});
afterEach(() => jest.clearAllMocks());

const block = (extra = {}) => ({ sourceCampaigns: ['CMP-P', 'CMP-N'], ...extra });
const merge = async (details: any = {}, existing?: any) => {
    const CampaignDetails: any = { tenantId: 'kb', additionalDetails: { integratedCampaign: block() }, ...details };
    await mergeSourceCampaigns({ body: { RequestInfo: { userInfo: { tenantId: 'kb' } }, CampaignDetails, ...(existing && { ExistingCampaignDetails: existing }) } } as any);
    return CampaignDetails;
};
const failure = async (details?: any, existing?: any) => merge(details, existing).then(() => 'merged', error => error.description);

describe('mergeSourceCampaigns', () => {
    describe('merging', () => {
        it('gives every boundary the tasks of exactly the campaigns that selected it', async () => {
            const merged = await merge();
            const tasks = resolveBoundaryTasks(merged, merged.boundaries);
            const codes = Object.fromEntries([...tasks].map(([boundary, list]) => [boundary, list.map(task => task.code)]));
            expect(codes).toEqual({ ROOT: ['POLIO', 'NETS'], A: ['POLIO'], B: ['POLIO', 'NETS'], C: ['NETS'] });
            expect(findIntegratedCampaignErrors(merged)).toEqual([]);
        });

        it('fills type, hierarchy, dates and rules, and keeps each task\'s own dates and source', async () => {
            const merged = await merge();
            expect(merged).toMatchObject({ projectType: 'POLIO', hierarchyType: 'ADMIN', startDate: 100, endDate: 300 });
            expect(merged.deliveryRules.map((r: any) => r.code)).toEqual(['POLIO', 'NETS']);
            expect(merged.additionalDetails.integratedCampaign.tasks).toEqual([
                { code: 'POLIO', name: 'POLIO', projectType: 'POLIO', campaignNumber: 'CMP-P', startDate: 100, endDate: 190 },
                { code: 'NETS', name: 'NETS', projectType: 'NETS', campaignNumber: 'CMP-N', startDate: 150, endDate: 300 },
            ]);
        });

        it('uses the project type\'s rule and products when a draft has none, and says so', async () => {
            const merged = await merge();
            expect(mdmsMock).toHaveBeenCalledTimes(1);
            expect(merged.deliveryRules[1].resources).toEqual([{ productVariantId: 'P-NETS', name: 'NETS' }]);
            expect(merged.additionalDetails.integratedCampaign.notes).toEqual([expect.stringMatching(/CMP-N: it has no delivery rule/)]);
        });

        it('keeps given names and shortens tasks to given campaign dates', async () => {
            const merged = await merge({ startDate: 120, endDate: 250, additionalDetails: { integratedCampaign: block({ tasks: [{ code: 'POLIO', name: 'Polio drops' }] }) } });
            expect(merged.additionalDetails.integratedCampaign.tasks).toMatchObject([{ name: 'Polio drops', startDate: 120, endDate: 190 }, { startDate: 150, endDate: 250 }]);
        });

        const taskCodes = (merged: any, boundaries: any[]) =>
            Object.fromEntries([...resolveBoundaryTasks(merged, boundaries)].map(([boundary, list]) => [boundary, list.map(task => task.code).join('+')]));

        it('keeps includeAllChildren, without listing the children, where the campaigns agree', async () => {
            for (const campaign of Object.values(campaigns)) campaign.boundaries.slice(1).forEach((b: any) => { b.includeAllChildren = true; });
            const merged = await merge();
            expect(expandMock).not.toHaveBeenCalled();
            expect(merged.boundaries.map((b: any) => [b.code, b.includeAllChildren])).toEqual([['ROOT', false], ['A', true], ['B', true], ['C', true]]);
            const children = ['A', 'B', 'C'].map(parent => ({ code: `${parent}1`, parent }));
            expect(taskCodes(merged, [...merged.boundaries, ...children])).toMatchObject({ A1: 'POLIO', B1: 'POLIO+NETS', C1: 'NETS' });
        });

        it('lists the children where only some campaigns cover them', async () => {
            campaigns['CMP-P'].boundaries = [{ code: 'ROOT', type: 'State', includeAllChildren: true }];
            const inserted = (code: string, parent: string) => ({ code, type: 'Ward', parent, insertedAfter: true });
            expandMock.mockResolvedValue([{ code: 'ROOT', type: 'State', includeAllChildren: true }, inserted('B', 'ROOT'), inserted('B1', 'B'), inserted('C', 'ROOT'), inserted('D', 'ROOT'), inserted('D1', 'D')] as any);
            campaigns['CMP-N'].boundaries[2].includeAllChildren = false;
            const merged = await merge();
            expect(expandMock).toHaveBeenCalledTimes(1);
            expect(merged.boundaries).toContainEqual({ code: 'D', type: 'Ward', parent: 'ROOT', includeAllChildren: true });
            expect(merged.boundaries.map((b: any) => b.code)).toEqual(['ROOT', 'B', 'B1', 'C', 'D']);
            expect(taskCodes(merged, merged.boundaries)).toEqual({ ROOT: 'POLIO+NETS', B: 'POLIO+NETS', B1: 'POLIO', C: 'POLIO+NETS', D: 'POLIO' });
        });

        it('gives children both tasks when only one campaign lists them below a boundary both cover fully', async () => {
            const whole = (...children: string[]) => [{ code: 'ROOT', type: 'State', includeAllChildren: true }, ...children.map(code => ({ code, type: 'Ward', parent: 'ROOT' }))];
            campaigns['CMP-P'].boundaries = whole('A', 'B');
            campaigns['CMP-N'].boundaries = whole();
            const merged = await merge();
            expect(merged.additionalDetails.integratedCampaign.boundaryTasks.map((entry: any) => entry.boundaryCode)).toEqual(['ROOT']);
            expect(taskCodes(merged, whole('A', 'B'))).toEqual({ ROOT: 'POLIO+NETS', A: 'POLIO+NETS', B: 'POLIO+NETS' });
        });

        it('reads the created campaign, not the change being drafted under the same number', async () => {
            const drafted = { ...polio(), status: 'drafted', boundaries: tree('Z') };
            searchMock.mockImplementation(async ({ campaignNumber }: any) => ({ responseData: campaignNumber === 'CMP-P' ? [drafted, campaigns['CMP-P']] : [campaigns[campaignNumber]] }) as any);
            expect((await merge()).boundaries.map((b: any) => b.code)).toEqual(['ROOT', 'A', 'B', 'C']);
            campaigns['CMP-P'].status = 'failed';
            expect(await failure()).toMatch(/CMP-P has a change in progress/);
        });

        it('writes a task entry only where it differs from the parent', async () =>
            expect((await merge()).additionalDetails.integratedCampaign.boundaryTasks.map((entry: any) => entry.boundaryCode)).toEqual(['ROOT', 'A', 'C']));
    });

    describe('campaigns of different hierarchies', () => {
        // What boundary-crosswalk's /match answers for its made-up villages; A06 has no shape there
        const villages = [
        {boundaryCode: 'A01', similarVillage: [{hierarchyType: 'HEALTH', boundaryCode: 'H01', confidence: 1.0}]},
        {boundaryCode: 'A04', similarVillage: [{hierarchyType: 'HEALTH', boundaryCode: 'H04', confidence: 1.0}]},
        {boundaryCode: 'A02', similarVillage: [{hierarchyType: 'HEALTH', boundaryCode: 'H02', confidence: 0.8854}]},
        {boundaryCode: 'A05', similarVillage: [{hierarchyType: 'HEALTH', boundaryCode: 'H05', confidence: 0.859}]},
        ];
        const node = (code: string, boundaryType: string, ...children: any[]): any => ({ code, boundaryType, children });
        const wards = [['A_WARD_1', 'A01', 'A02', 'A03'], ['A_WARD_2', 'A04', 'A05', 'A06']];
        const list = (codes: string[], parent: string, extra = {}) => codes.map(code => ({ code, type: 'VILLAGE', parent, ...extra }));
        const given = (extra: any = { villages }) => ({ additionalDetails: { integratedCampaign: block(extra) } });

        beforeEach(() => {
            treeMock.mockResolvedValue({ TenantBoundary: [{ boundary: [node('ADM', 'STATE', ...wards.map(([ward, ...codes]) => node(ward, 'WARD', ...codes.map(code => node(code, 'VILLAGE')))))] }] } as any);
            campaigns['CMP-P'].boundaries = [{ code: 'ADM', type: 'STATE' }, { code: 'A_WARD_1', type: 'WARD', parent: 'ADM' }, ...list(['A01', 'A02', 'A03'], 'A_WARD_1')];
            Object.assign(campaigns['CMP-N'], { hierarchyType: 'HEALTH', boundaries: [{ code: 'HLT', type: 'STATE' }, { code: 'H_AREA_1', type: 'HEALTH_AREA', parent: 'HLT' }, ...list(['H01', 'H02', 'H04'], 'H_AREA_1')] });
        });

        it('gives a village both tasks when similarVillage says the two codes are the same place', async () => {
            const merged = await merge(given());
            expect(treeMock).toHaveBeenCalledWith('kb', 'ADMIN', true, true, false, undefined, expect.anything());
            expect(merged.hierarchyType).toBe('ADMIN');
            expect(findIntegratedCampaignErrors(merged)).toEqual([]);
            const codes = Object.fromEntries([...resolveBoundaryTasks(merged, merged.boundaries)].map(([code, tasks]) => [code, tasks.map(task => task.code).join('+')]));
            expect(codes).toEqual({ ADM: 'POLIO+NETS', A_WARD_1: 'POLIO+NETS', A01: 'POLIO+NETS', A02: 'POLIO+NETS', A03: 'POLIO', A_WARD_2: 'NETS', A04: 'NETS' });
        });
        it('keeps the villages, so saving again merges the same way', async () => {
            const first = await merge(given());
            expect(first.additionalDetails.integratedCampaign.villages).toEqual(villages);
            const again = await merge({ additionalDetails: {} }, { campaignNumber: 'CMP-M', additionalDetails: first.additionalDetails });
            expect(again.boundaries).toEqual(first.boundaries);
        });
        it('lists the villages behind a fully covered area that has no match itself', async () => {
            campaigns['CMP-N'].boundaries = [{ code: 'HLT', type: 'STATE' }, { code: 'H_AREA_1', type: 'HEALTH_AREA', parent: 'HLT', includeAllChildren: true }];
            expandMock.mockResolvedValue([...campaigns['CMP-N'].boundaries, ...list(['H01', 'H02'], 'H_AREA_1', { insertedAfter: true })] as any);
            const merged = await merge(given());
            expect(merged.boundaries.map((b: any) => b.code).sort()).toEqual(['A01', 'A02', 'A03', 'ADM', 'A_WARD_1']);
        });
        it('refuses a village without a match instead of dropping it', async () => {
            campaigns['CMP-N'].boundaries.push(...list(['H06'], 'H_AREA_1'));
            expect(await failure(given())).toMatch(/1 of the places CMP-N covers in HEALTH have no similar village in ADMIN: H06/);
        });
        it('merges on a match under 0.8 and records it in the notes', async () => {
            const unsure = { boundaryCode: 'A03', similarVillage: [{ hierarchyType: 'HEALTH', boundaryCode: 'H03', confidence: 0.68 }] };
            campaigns['CMP-N'].boundaries.push(...list(['H03'], 'H_AREA_1'));
            const merged = await merge(given({ villages: [...villages, unsure] }));
            expect(merged.additionalDetails.integratedCampaign.notes).toContain('CMP-N: H03 (HEALTH) is merged into A03 on a match of 0.68, under 0.8');
            const tasks = resolveBoundaryTasks(merged, merged.boundaries).get('A03' as any);
            expect(tasks?.map(task => task.code)).toEqual(['POLIO', 'NETS']);
        });
        it('notes nothing for a sure match, or for a weak one the source does not cover', async () => {
            const unused = { boundaryCode: 'A03', similarVillage: [{ hierarchyType: 'HEALTH', boundaryCode: 'H03', confidence: 0.68 }] };
            for (const extra of [{ villages }, { villages: [...villages, unused] }]) {
                const { notes } = (await merge(given(extra))).additionalDetails.integratedCampaign;
                expect(notes.filter((note: string) => note.includes('on a match of'))).toEqual([]);
            }
        });
        it('refuses a village matched twice whatever the confidence, and different hierarchies without any villages', async () => {
            const twice = { boundaryCode: 'A03', similarVillage: [{ hierarchyType: 'HEALTH', boundaryCode: 'H01', confidence: 0.3 }] };
            expect(await failure(given({ villages: [...villages, twice] }))).toMatch(/already matched to another village/);
            expect(await failure()).toMatch(/different boundary hierarchies: ADMIN, HEALTH; name the same villages/);
        });
        it('can use the hierarchy the merged campaign asks for', async () => {
            treeMock.mockResolvedValue({ TenantBoundary: [{ boundary: [node('HLT', 'STATE', node('H_AREA_1', 'HEALTH_AREA', ...['H01', 'H02', 'H04'].map(code => node(code, 'VILLAGE'))))] }] } as any);
            campaigns['CMP-P'].boundaries.pop();
            const swapped = ['01', '02'].map(end => ({ boundaryCode: `H${end}`, similarVillage: [{ hierarchyType: 'ADMIN', boundaryCode: `A${end}`, confidence: 0.9 }] }));
            const merged = await merge({ hierarchyType: 'HEALTH', ...given({ villages: swapped }) });
            expect(merged.hierarchyType).toBe('HEALTH');
            expect(merged.boundaries.map((b: any) => b.code)).toEqual(['HLT', 'H_AREA_1', 'H01', 'H02', 'H04']);
        });
    });

    describe('saving again', () => {
        const existing = { campaignNumber: 'CMP-M', additionalDetails: { other: 1, integratedCampaign: block({ tasks: [{ code: 'NETS', name: 'Bed nets' }] }) } };

        it('stays merged, with its names, when the console drops the block', async () => {
            const merged = await merge({ additionalDetails: { key: 2 } }, existing);
            expect(merged.additionalDetails).toMatchObject({ key: 2, integratedCampaign: { sourceCampaigns: ['CMP-P', 'CMP-N'], tasks: [{ name: 'POLIO' }, { name: 'Bed nets' }] } });
        });
        it('keeps the saved details when the request has none', async () =>
            expect((await merge({ additionalDetails: undefined }, existing)).additionalDetails.other).toBe(1));
        it('is turned off by an explicit null', async () => {
            const details = await merge({ additionalDetails: { integratedCampaign: null } }, existing);
            expect(details.boundaries).toBeUndefined();
        });
    });

    describe('campaigns it leaves alone', () => {
        it.each([
            ['an ordinary campaign', { additionalDetails: {} }],
            ['a hand-written integrated campaign', { additionalDetails: { integratedCampaign: { tasks: [], boundaryTasks: [] } } }],
            ['a child campaign', { parentId: 'x' }],
        ])('%s', async (_, details) => {
            await merge(details);
            expect(searchMock).not.toHaveBeenCalled();
        });
    });

    describe('refusals', () => {
        const withBlock = (integratedCampaign: any) => ({ additionalDetails: { integratedCampaign } });

        it('refuses the campaigns of a tenant other than the user\'s, before reading them', async () => {
            expect(await failure({ tenantId: 'other' })).toMatch(/tenantId is not matching with userInfo/);
            expect(searchMock).not.toHaveBeenCalled();
        });
        it('refuses a wrong list of campaigns', async () => {
            expect(await failure(withBlock({ sourceCampaigns: ['CMP-P'] }))).toMatch(/sourceCampaigns/);
            expect(await failure(withBlock({ sourceCampaigns: ['CMP-P', 'CMP-P'] }))).toMatch(/named twice/);
            expect(await failure(withBlock({ sourceCampaigns: ['CMP-P', 'CMP-X'] }))).toMatch(/CMP-X was not found/);
            expect(await failure({}, { campaignNumber: 'CMP-P' })).toMatch(/into itself/);
            expect(await failure({ tenantId: undefined })).toMatch(/tenantId/);
        });
        it.each([
            ['cancelled', { status: 'cancelled' }, /is cancelled/],
            ['of the same type', { projectType: 'POLIO' }, /both of type POLIO/],
            ['in another hierarchy', { hierarchyType: 'OTHER' }, /different boundary hierarchies/],
            ['without boundaries', { boundaries: [] }, /has no boundaries/],
            ['without dates', { startDate: null }, /has no dates/],
            ['already integrated', { additionalDetails: { integratedCampaign: {} } }, /itself an integrated campaign/],
        ])('refuses a source %s', async (_, change, reason) => {
            Object.assign(campaigns['CMP-N'], change);
            expect(await failure()).toMatch(reason);
        });
        it('refuses a missing rule it would have to invent', async () => {
            mdmsMock.mockResolvedValue({ mdms: [] } as any);
            expect(await failure()).toMatch(/has no delivery rule, and neither has/);
            mdmsMock.mockResolvedValue({ mdms: [{ data: rule('NETS', 'HOUSEHOLD', 'memberCount>0', [[1, 2], [3, 4]]) }] } as any);
            expect(await failure()).toMatch(/several rounds whose dates are not known/);
        });
        it('refuses several rules in one source, other dates and another hierarchy', async () => {
            expect(await failure({ startDate: 195 })).toMatch(/CMP-P does not run between/);
            expect(await failure({ hierarchyType: 'OTHER' })).toMatch(/hierarchy ADMIN, not OTHER/);
            campaigns['CMP-P'].deliveryRules.push(campaigns['CMP-P'].deliveryRules[0]);
            expect(await failure()).toMatch(/2 delivery rules/);
        });
    });
});
