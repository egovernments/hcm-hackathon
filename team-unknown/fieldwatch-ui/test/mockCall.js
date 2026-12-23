// Calls the in-browser mock the way http.js does: POST /fieldwatch<path>
// with RequestInfo and the demo tenant. Not a test file itself.
import { mockRequest } from "../src/mock/server.js";

export const call = (path, body = {}, params = {}) => {
  const query = new URLSearchParams({ tenantId: "demo", ...params });
  return mockRequest("POST", `/fieldwatch${path}?${query}`, {
    RequestInfo: { apiId: "fieldwatch", ver: "1.0", ts: 0, msgId: "0|en_IN", authToken: "made-up-test-value" },
    ...body,
  });
};

/** Signs a demo user in for the mock (it keeps the user for the tab). */
export const as = (user) => sessionStorage.setItem("fw_mock_session", user);

export const metrics = async () => (await call("/metrics/v1/_search", { Metrics: {} })).Metrics;
export const flag = async (id) => (await call("/flag/v1/_search", { Flag: { id: [id] } }, { limit: 1, offset: 0 })).Flags[0];
