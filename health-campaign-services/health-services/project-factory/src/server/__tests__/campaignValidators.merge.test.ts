jest.mock('../utils/logger', () => ({ logger: { info: jest.fn(), error: jest.fn(), warn: jest.fn(), debug: jest.fn() }, getFormattedStringForDebug: jest.fn() }));
jest.mock('../utils/redisUtils', () => ({ redis: { get: jest.fn(), set: jest.fn(), del: jest.fn(), expire: jest.fn() }, checkRedisConnection: jest.fn().mockResolvedValue(false) }));
jest.mock('../kafka/Producer', () => ({ produceModifiedMessages: jest.fn() }));
jest.mock('../utils/request', () => ({ httpRequest: jest.fn(), defaultheader: {} }));
jest.mock('../utils/db', () => ({ executeQuery: jest.fn(), getTableName: jest.fn() }));
jest.mock('../service/campaignManageService', () => ({ searchProjectTypeCampaignService: jest.fn() }));
jest.mock('../service/integratedCampaignService', () => ({ mergeSourceCampaigns: jest.fn() }));

import { validateProjectCampaignRequest } from '../validators/campaignValidators';
import { searchProjectTypeCampaignService } from '../service/campaignManageService';
import { mergeSourceCampaigns } from '../service/integratedCampaignService';

const mergeMock = jest.mocked(mergeSourceCampaigns);

describe('validateProjectCampaignRequest', () => {
    afterEach(() => jest.clearAllMocks());

    it('merges the source campaigns before it checks what a create must contain', async () => {
        mergeMock.mockRejectedValueOnce(new Error('merge reached'));
        const request = { body: { CampaignDetails: { action: 'create', tenantId: 'kb' } } };
        await expect(validateProjectCampaignRequest(request, 'create')).rejects.toThrow('merge reached');
        mergeMock.mockResolvedValueOnce(undefined);
        await expect(validateProjectCampaignRequest(request, 'create')).rejects.not.toThrow('merge reached');
    });

    it('has the saved campaign at hand when an update is merged', async () => {
        const saved = { campaignNumber: 'CMP-M', status: 'drafted' };
        jest.mocked(searchProjectTypeCampaignService).mockResolvedValue({ CampaignDetails: [saved] });
        mergeMock.mockImplementationOnce(async request => { throw new Error(request.body.ExistingCampaignDetails?.campaignNumber); });
        const request = { body: { CampaignDetails: { id: '1', action: 'draft', tenantId: 'kb', isActive: true } } };
        await expect(validateProjectCampaignRequest(request, 'update')).rejects.toThrow('CMP-M');
    });
});
