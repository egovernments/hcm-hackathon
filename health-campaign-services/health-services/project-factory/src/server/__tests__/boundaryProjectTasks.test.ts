/**
 * One project is created per boundary, from one shared payload. A boundary with no tasks of its
 * own must get the campaign's plain project, not the tasks of the boundary created before it.
 */

jest.mock('../utils/logger', () => ({
    logger: { info: jest.fn(), error: jest.fn(), warn: jest.fn(), debug: jest.fn() },
}));
jest.mock('../kafka/Producer', () => ({ produceModifiedMessages: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../service/campaignManageService', () => ({ searchProjectTypeCampaignService: jest.fn() }));
jest.mock('../utils/request', () => ({ httpRequest: jest.fn() }));
jest.mock('../api/coreApis', () => ({ searchMDMSDataViaV2Api: jest.fn(), searchBoundaryRelationshipData: jest.fn() }));
jest.mock('../api/campaignApis', () => ({ confirmProjectParentCreation: jest.fn().mockResolvedValue({}) }));
jest.mock('../utils/campaignUtils', () => ({ getLocalizedName: jest.fn(), populateBoundariesRecursively: jest.fn() }));
jest.mock('../utils/genericUtils', () => ({ getMappingDataRelatedToCampaign: jest.fn(), getRelatedDataWithCampaign: jest.fn() }));
jest.mock('../utils/transforms/projectTypeUtils', () => ({ enrichProjectDetailsFromCampaignDetails: jest.fn() }));
jest.mock('../utils/onGoingCampaignUpdateUtils', () => ({ fetchProjectsWithBoundaryCodeAndReferenceId: jest.fn() }));
jest.mock('../utils/sheetManageUtils', () => ({ validateResourceDetailsBeforeProcess: jest.fn() }));
jest.mock('../utils/interventionUtils', () => ({
    toInterventions: (task: { code: string }) => [{ code: task.code }],
}));
jest.mock('../config', () => ({
    __esModule: true,
    default: {
        host: { projectHost: 'http://project/' },
        paths: { projectCreate: 'project/v1/_create' },
        kafka: { KAFKA_UPDATE_SHEET_DATA_TOPIC: 'update-sheet-data' },
        values: { skipParentProjectConfirmation: true },
    },
}));

import { TemplateClass } from '../processFlowClasses/boundary-processClass';
import { httpRequest } from '../utils/request';

const task = (code: string) => ({
    code, name: code, startDate: 1, endDate: 2,
    projectType: { id: `id-${code}`, code, group: `group-${code}`, beneficiaryType: 'INDIVIDUAL' },
});
const row = (boundaryCode: string) => ({ data: { HCM_ADMIN_CONSOLE_BOUNDARY_CODE: boundaryCode } });

/** Creates projects for the boundaries in order and returns the project sent for each. */
async function projectsSentFor(boundaryMap: Record<string, object>): Promise<any[]> {
    const sent: any[] = [];
    (httpRequest as jest.Mock).mockImplementation(async (_url: string, body: any) => {
        const project = JSON.parse(JSON.stringify(body.Projects[0]));
        sent.push(project);
        return { Project: [{ id: `project-${project.address.boundary}`, name: 'x' }] };
    });
    const Projects = [{ name: 'campaign', projectTypeId: 'id-PLAIN', additionalDetails: { projectType: { code: 'PLAIN' } } }];
    await (TemplateClass as any).processProjectCreationInOrder(
        Object.keys(boundaryMap).map(row), 'tenant', 'CMP-1', { beneficiaries: [] },
        { Projects }, Projects, boundaryMap, 'user-uuid'
    );
    return sent;
}

describe('a project per boundary', () => {
    beforeEach(() => jest.clearAllMocks());

    it('gives a boundary with no tasks the plain project, not the tasks of the boundary before it', async () => {
        const [first, second] = await projectsSentFor({
            A: { type: 'VILLAGE', integratedTasks: [task('POLIO')] },
            B: { type: 'VILLAGE' },
        });
        expect(first.additionalDetails.integratedTasks.map((t: any) => t.code)).toEqual(['POLIO']);
        expect(first.projectTypeId).toBe('id-POLIO');

        expect(second.address.boundary).toBe('B');
        expect(second.projectTypeId).toBe('id-PLAIN');
        expect(second.additionalDetails).toEqual({ projectType: { code: 'PLAIN' } });
    });

    it('gives each boundary only its own tasks', async () => {
        const sent = await projectsSentFor({
            A: { type: 'VILLAGE', integratedTasks: [task('POLIO'), task('MALARIA')] },
            B: { type: 'VILLAGE', integratedTasks: [task('MALARIA')] },
        });
        expect(sent.map(p => p.additionalDetails.interventions.map((i: any) => i.code))).toEqual([['POLIO', 'MALARIA'], ['MALARIA']]);
        expect(sent[1].projectTypeId).toBe('id-MALARIA');
    });

    it('does not carry a parent over to a boundary that has none', async () => {
        const [, child, other] = await projectsSentFor({
            A: { type: 'DISTRICT' },
            B: { type: 'VILLAGE', parent: 'A' },
            C: { type: 'DISTRICT' },
        });
        expect(child.parent).toBe('project-A');
        expect(other.parent).toBeNull();
    });
});
