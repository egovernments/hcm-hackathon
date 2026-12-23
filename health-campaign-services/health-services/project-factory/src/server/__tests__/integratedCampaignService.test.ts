jest.mock('../utils/logger', () => ({ logger: { info: jest.fn(), error: jest.fn(), warn: jest.fn(), debug: jest.fn() }, getFormattedStringForDebug: jest.fn() }));
jest.mock('../utils/redisUtils', () => ({ redis: { get: jest.fn(), set: jest.fn(), del: jest.fn(), expire: jest.fn() }, checkRedisConnection: jest.fn().mockResolvedValue(false) }));
jest.mock('../api/coreApis', () => ({ searchMDMSDataViaV2Api: jest.fn() }));
jest.mock('../utils/campaignUtils', () => ({ searchProjectCampaignResourcData: jest.fn() }));
jest.mock('../utils/onGoingCampaignUpdateUtils', () => ({ getAllBoundariesFromCampaign: jest.fn() }));

import { mergeSourceCampaigns } from '../service/integratedCampaignService';
import { searchMDMSDataViaV2Api } from '../api/coreApis';
import { searchProjectCampaignResourcData } from '../utils/campaignUtils';
import { getAllBoundariesFromCampaign } from '../utils/onGoingCampaignUpdateUtils';
import { findIntegratedCampaignErrors, resolveBoundaryTasks } from '../utils/integratedCampaignUtils';

const searchMock = jest.mocked(searchProjectCampaignResourcData);
const mdmsMock = jest.mocked(searchMDMSDataViaV2Api);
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
