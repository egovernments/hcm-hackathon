// Reads HCM through its own APIs. Only searches: nothing here can change HCM.
export class HcmError extends Error {}

export function createHcmClient(config, fetcher = fetch) {
  let token = config.token;

  async function send(url, options) {
    let response;
    try {
      response = await fetcher(url, { ...options, signal: AbortSignal.timeout(config.timeoutMs) });
    } catch (error) {
      throw new HcmError(error?.name === 'TimeoutError' ? 'HCM took too long to answer' : 'HCM could not be reached');
    }
    if (!response.ok) throw Object.assign(new HcmError(`HCM answered with status ${response.status}`), { status: response.status });
    try {
      return await response.json();
    } catch {
      throw new HcmError('HCM sent an answer that could not be read');
    }
  }

  async function login() {
    if (!config.username || !config.password) throw new HcmError('HCM needs HCM_TOKEN, or HCM_USERNAME and HCM_PASSWORD');
    const body = new URLSearchParams({
      username: config.username, password: config.password, userType: 'EMPLOYEE', tenantId: config.tenantId, scope: 'read', grant_type: 'password',
    });
    const answer = await send(`${config.url}/user/oauth/token`, {
      method: 'POST', body,
      headers: { Authorization: `Basic ${Buffer.from('egov-user-client:').toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    });
    if (!answer?.access_token) throw new HcmError('HCM login gave no token');
    token = answer.access_token;
  }

  async function post(path, query, body = {}) {
    if (!token) await login();
    const call = () => send(`${config.url}${path}${query ? `?${new URLSearchParams(query)}` : ''}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ RequestInfo: { apiId: 'campaign-assistant', authToken: token, msgId: `${Date.now()}|${config.locale}` }, ...body }),
    });
    try {
      return await call();
    } catch (error) {
      if (error.status !== 401 || !config.username) throw error;
      await login();
      return call();
    }
  }

  return {
    // Every created campaign that touches the period. HCM wants the period's end as startDate and its start as endDate.
    async campaigns(periodStartMs, periodEndMs) {
      const found = new Map();
      const limit = 100;
      for (let offset = 0; offset < 20000; offset += limit) {
        const answer = await post(config.campaignPath, null, {
          CampaignDetails: {
            tenantId: config.tenantId, status: ['created'], campaignsIncludeDates: true,
            startDate: periodEndMs, endDate: periodStartMs,
            pagination: { limit, offset, sortBy: 'createdTime', sortOrder: 'asc' },
          },
        });
        const page = answer?.CampaignDetails;
        if (!Array.isArray(page)) throw new HcmError('HCM sent no campaign list');
        for (const row of page) if (row?.id) found.set(row.id, row);
        if (page.length < limit) return [...found.values()];
      }
      throw new HcmError('HCM has more campaigns than this part can read');
    },

    async project(projectId) {
      const answer = await post(config.projectPath, { tenantId: config.tenantId, limit: 1, offset: 0, includeDescendants: true },
        { Projects: [{ id: projectId, tenantId: config.tenantId }] });
      const project = answer?.Project?.find((p) => p?.id === projectId);
      if (!project) throw new HcmError('HCM has no project for this campaign');
      return project;
    },

    // Names of places. Without them the calendar still works and shows codes.
    async placeNames(hierarchy) {
      const answer = await post(config.namesPath, {
        tenantId: config.tenantId, locale: config.locale, module: `hcm-boundary-${String(hierarchy).toLowerCase()}`,
      });
      return new Map((answer?.messages ?? []).filter((m) => m?.code && m?.message).map((m) => [m.code, m.message]));
    },
  };
}
