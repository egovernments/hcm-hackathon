import { build } from "esbuild";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { DEMO_HOUSEHOLDS, DEMO_PASSWORD, DEMO_USERS, demoCampaign } from "./campaign.js";
import { birthDateFor } from "../src/domain.js";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));

/** Loads project-factory's own code, so the demo projects are what the service would create. */
async function loadProjectFactory() {
  const { outputFiles } = await build({
    entryPoints: [here("../../health-campaign-services/health-services/project-factory/src/server/utils/integratedCampaignUtils.ts")],
    bundle: true, write: false, format: "esm", platform: "node", nodePaths: [here("../node_modules")],
  });
  return import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString("base64")}`);
}

export async function createProjects(now) {
  const { resolveBoundaryTasks, withIntegratedTasks } = await loadProjectFactory();
  const campaign = demoCampaign(now);
  const tasks = resolveBoundaryTasks(campaign, campaign.boundaries);
  const rootId = `project-${campaign.boundaries[0].code}`;
  return campaign.boundaries.map(({ code, name, type, parent }) => withIntegratedTasks({
    id: `project-${code}`, tenantId: campaign.tenantId, name: campaign.campaignName, projectType: campaign.projectType,
    referenceID: campaign.campaignNumber, parent: parent ? rootId : null,
    startDate: campaign.startDate, endDate: campaign.endDate,
    address: { tenantId: campaign.tenantId, boundary: code, boundaryType: type, locality: { code, name } },
    additionalDetails: { projectType: campaign.deliveryRules[0], hierarchyType: campaign.hierarchyType },
  }, tasks.get(code)));
}

class ApiError extends Error {
  constructor(status, code, message) { super(message); Object.assign(this, { status, code }); }
}

// Statuses for which health-project refuses resources (project.task.no.resource.validation.status)
const NO_RESOURCE = ["ADMINISTRATION_FAILED", "BENEFICIARY_REFUSED", "CLOSED_HOUSEHOLD", "NOT_ADMINISTERED", "BENEFICIARY_DIED", "BENEFICIARY_MIGRATED", "BENEFICIARY_ABSENT", "VACCINATED_ELSEWHERE"];

/** Connect middleware that answers the DIGIT calls this app makes, from memory. */
export async function createDigitMock({ now = Date.now() } = {}) {
  const projects = await createProjects(now);
  const users = DEMO_USERS.map((user, index) => ({ ...user, uuid: `user-${index + 1}`, tenantId: "demo" }));
  const staff = users.flatMap((user) => user.boundaries.map((code) => ({ id: `staff-${user.uuid}-${code}`, tenantId: "demo", userId: user.uuid, projectId: `project-${code}` })));
  const tokens = new Map();
  const store = { Household: [], HouseholdMember: [], Individual: [], ProjectBeneficiary: [], Task: [] };

  const save = (entity, item, userId) => {
    if (!item?.tenantId || !item?.clientReferenceId) throw new ApiError(400, "INVALID_REQUEST", "tenantId and clientReferenceId are required");
    if (store[entity].some((saved) => saved.clientReferenceId === item.clientReferenceId)) throw new ApiError(400, "DUPLICATE_ENTITY", "This record is already saved");
    const saved = { ...item, id: randomUUID(), rowVersion: 1, auditDetails: { createdBy: userId, createdTime: Date.now() } };
    store[entity].push(saved);
    return saved;
  };
  const mustExist = (entity, clientReferenceId) => {
    if (!store[entity].some((saved) => saved.clientReferenceId === clientReferenceId)) throw new ApiError(400, "NON_EXISTENT_RELATED_ENTITY", "Related entity does not exist in db");
  };
  const check = {
    HouseholdMember: (m) => { mustExist("Household", m.householdClientReferenceId); mustExist("Individual", m.individualClientReferenceId); },
    ProjectBeneficiary: (b) => mustExist("Individual", b.beneficiaryClientReferenceId),
    Task: (t) => {
      mustExist("ProjectBeneficiary", t.projectBeneficiaryClientReferenceId);
      if (Boolean(t.resources?.length) === NO_RESOURCE.includes(t.status)) throw new ApiError(400, "TASK_NOT_ALLOWED", `resources do not fit status ${t.status}`);
    },
  };
  const matches = (criteria) => (item) => Object.entries(criteria ?? {}).every(([key, wanted]) => !Array.isArray(wanted) || wanted.includes(item[key]));

  for (const project of projects.filter((p) => p.parent)) {
    const { boundary } = project.address;
    DEMO_HOUSEHOLDS.forEach(([head, landmark, ...children], index) => {
      const household = `hh-${boundary}-${index}`;
      const address = { tenantId: "demo", type: "PERMANENT", landmark, locality: project.address.locality };
      save("Household", { clientReferenceId: household, tenantId: "demo", memberCount: children.length + 1, address });
      [[head, "OTHER", 400], ...children].forEach(([name, gender, months], position) => {
        const person = `${household}-${position}`;
        const [givenName, familyName] = name.split(" ");
        save("Individual", { clientReferenceId: person, tenantId: "demo", name: { givenName, familyName }, gender, dateOfBirth: birthDateFor(months, now) });
        save("HouseholdMember", { clientReferenceId: `${person}-m`, tenantId: "demo", householdClientReferenceId: household, individualClientReferenceId: person, isHeadOfHousehold: position === 0 });
        save("ProjectBeneficiary", { clientReferenceId: `${person}-b`, tenantId: "demo", projectId: project.id, beneficiaryClientReferenceId: person });
      });
    });
  }

  const create = (entity) => ({ body, user }) => {
    check[entity]?.(body[entity]);
    return { [entity]: save(entity, body[entity], user.uuid) };
  };
  const search = (entity, responseKey, items = store[entity]) => ({ body, query }) => {
    const found = items.filter(matches(body[entity]));
    const offset = Number(query.get("offset") ?? 0);
    return { [responseKey]: found.slice(offset, offset + Number(query.get("limit") ?? 10)), TotalCount: found.length };
  };
  const routes = {
    "/health-project/staff/v1/_search": ({ body }) => ({ ProjectStaff: staff.filter((s) => body.ProjectStaff.staffId.includes(s.userId)) }),
    "/health-project/v1/_search": ({ body }) => ({ Project: projects.filter((p) => body.Projects.some((wanted) => wanted.id === p.id)) }),
    "/household/v1/_create": create("Household"),
    "/household/v1/_search": search("Household", "Households"),
    "/household/member/v1/_create": create("HouseholdMember"),
    "/household/member/v1/_search": search("HouseholdMember", "HouseholdMembers"),
    "/health-individual/v1/_create": create("Individual"),
    "/health-individual/v1/_search": search("Individual", "Individual"),
    "/health-project/beneficiary/v1/_create": create("ProjectBeneficiary"),
    "/health-project/beneficiary/v1/_search": search("ProjectBeneficiary", "ProjectBeneficiaries"),
    "/health-project/task/v1/_create": create("Task"),
    "/health-project/task/v1/_search": search("Task", "Tasks"),
  };

  return async function digitMock(req, res, next) {
    const url = new URL(req.url, "http://localhost");
    const isLogin = url.pathname === "/user/oauth/token";
    if (!isLogin && !routes[url.pathname]) return next();
    const reply = (status, data) => { res.statusCode = status; res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(data)); };
    try {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      if (isLogin) {
        const form = new URLSearchParams(raw);
        const user = users.find((u) => u.userName === form.get("username"));
        if (!user || form.get("password") !== DEMO_PASSWORD) return reply(400, { error: "invalid_request", error_description: "Invalid login credentials" });
        const token = randomUUID();
        tokens.set(token, user);
        const { uuid, userName, name, tenantId } = user;
        return reply(200, { access_token: token, UserRequest: { uuid, userName, name, tenantId } });
      }
      const body = JSON.parse(raw);
      const user = tokens.get(body.RequestInfo?.authToken);
      if (!user) throw new ApiError(401, "INVALID_TOKEN", "Sign in again");
      reply(200, routes[url.pathname]({ body, user, query: url.searchParams }));
    } catch (error) {
      reply(error.status ?? 500, { Errors: [{ code: error.code ?? "INTERNAL_SERVER_ERROR", message: error.message }] });
    }
  };
}
