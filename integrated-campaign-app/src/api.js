import { describeRecord, GIVEN, birthDateFor } from "./domain.js";

const TENANT_ID = import.meta.env?.VITE_TENANT_ID ?? "demo";
const PAGE = 500;
const IDS_PER_SEARCH = 100;
const RETRY_DELAYS = [1000, 2000, 4000];

export class ApiError extends Error {
  constructor(message, { status, codes = [] } = {}) {
    super(message);
    this.status = status;
    this.codes = codes;
  }
}

async function send(path, options) {
  let response;
  try {
    response = await fetch(path, { method: "POST", ...options });
  } catch {
    throw new ApiError("No connection to the server. Check the network and try again.");
  }
  const data = await response.json().catch(() => ({}));
  if (response.ok) return data;
  const errors = data.Errors ?? [];
  throw new ApiError(errors[0]?.message ?? data.error_description ?? `The server answered with an error (${response.status}).`, {
    status: response.status, codes: errors.map((error) => error.code),
  });
}

export async function signIn(username, password) {
  const data = await send("/user/oauth/token", {
    // egov-user-client with an empty secret: the public client every DIGIT app signs in with
    headers: { Authorization: "Basic ZWdvdi11c2VyLWNsaWVudDo=", "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ username, password, tenantId: TENANT_ID, userType: "EMPLOYEE", scope: "read", grant_type: "password" }),
  });
  return { token: data.access_token, user: data.UserRequest };
}

export function createApi({ token, user }) {
  const tenantId = user.tenantId ?? TENANT_ID;

  const post = (path, body, params = {}) => {
    const ts = Date.now();
    const RequestInfo = { apiId: "hcm", ver: ".01", ts, msgId: `${ts}|en_IN`, authToken: token, userInfo: user };
    return send(`${path}?${new URLSearchParams({ tenantId, ...params })}`, {
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ RequestInfo, ...body }),
    });
  };

  async function searchAll(path, entity, criteria, responseKey) {
    const found = [];
    for (let offset = 0; ; offset += PAGE) {
      const page = (await post(path, { [entity]: criteria }, { limit: PAGE, offset }))[responseKey] ?? [];
      found.push(...page);
      if (page.length < PAGE) return found;
    }
  }

  async function searchByIds(path, entity, key, ids, responseKey) {
    const unique = [...new Set(ids)];
    const found = [];
    for (let i = 0; i < unique.length; i += IDS_PER_SEARCH) {
      found.push(...await searchAll(path, entity, { [key]: unique.slice(i, i + IDS_PER_SEARCH) }, responseKey));
    }
    return found;
  }

  // Services save asynchronously, so a record that was just created can be unknown to the next service for a moment.
  async function create(path, entity, item) {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await post(path, { [entity]: item });
      } catch (error) {
        const notSavedYet = error.codes?.some((code) => code.startsWith("NON_EXISTENT"));
        if (!notSavedYet || attempt >= RETRY_DELAYS.length) throw error;
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS[attempt]));
      }
    }
  }

  const auditNow = () => ({ createdBy: user.uuid, lastModifiedBy: user.uuid, createdTime: Date.now(), lastModifiedTime: Date.now() });

  return {
    async myProjects() {
      const staff = await searchAll("/health-project/staff/v1/_search", "ProjectStaff", { staffId: [user.uuid] }, "ProjectStaff");
      const ids = [...new Set(staff.map((item) => item.projectId))];
      if (!ids.length) return [];
      return (await post("/health-project/v1/_search", { Projects: ids.map((id) => ({ id, tenantId })) }, { limit: PAGE, offset: 0 })).Project ?? [];
    },

    /** Households registered in this project, each with its members and what they already received. */
    async households(project, tasks) {
      const beneficiaries = await searchAll("/health-project/beneficiary/v1/_search", "ProjectBeneficiary", { projectId: [project.id] }, "ProjectBeneficiaries");
      if (!beneficiaries.length) return [];
      const personIds = beneficiaries.map((b) => b.beneficiaryClientReferenceId);
      const [records, people, links] = await Promise.all([
        searchAll("/health-project/task/v1/_search", "Task", { projectId: [project.id] }, "Tasks"),
        searchByIds("/health-individual/v1/_search", "Individual", "clientReferenceId", personIds, "Individual"),
        searchByIds("/household/member/v1/_search", "HouseholdMember", "individualClientReferenceId", personIds, "HouseholdMembers"),
      ]);
      const households = await searchByIds("/household/v1/_search", "Household", "clientReferenceId", links.map((l) => l.householdClientReferenceId), "Households");

      const beneficiaryOf = new Map(beneficiaries.map((b) => [b.beneficiaryClientReferenceId, b.clientReferenceId]));
      const personOf = new Map(people.map((p) => [p.clientReferenceId, p]));
      const recordsOf = groupBy(records, (r) => r.projectBeneficiaryClientReferenceId);
      const linksOf = groupBy(links, (l) => l.householdClientReferenceId);

      return households.map((household) => ({
        id: household.clientReferenceId,
        landmark: household.address?.landmark ?? "",
        createdTime: household.auditDetails?.createdTime ?? 0,
        members: (linksOf.get(household.clientReferenceId) ?? [])
          .filter((link) => personOf.get(link.individualClientReferenceId)?.dateOfBirth)
          .sort((a, b) => Number(b.isHeadOfHousehold) - Number(a.isHeadOfHousehold))
          .map((link) => {
            const person = personOf.get(link.individualClientReferenceId);
            const beneficiaryId = beneficiaryOf.get(person.clientReferenceId);
            return {
              id: person.clientReferenceId, beneficiaryId, isHead: Boolean(link.isHeadOfHousehold),
              name: [person.name?.givenName, person.name?.familyName].filter(Boolean).join(" "),
              gender: person.gender, dateOfBirth: person.dateOfBirth,
              records: (recordsOf.get(beneficiaryId) ?? []).map((record) => describeRecord(record, tasks)),
            };
          }),
      }));
    },

    /**
     * One registration serves every task. `draft` keeps its ids and finished steps, so pressing Save
     * again after a failure continues where it stopped instead of registering people twice.
     */
    async register(project, draft, now) {
      const step = async (key, action) => {
        if (draft.saved.has(key)) return;
        try {
          await action();
        } catch (error) {
          // The first try reached the server but its answer did not reach us
          if (!error.codes?.some((code) => code.startsWith("DUPLICATE"))) throw error;
        }
        draft.saved.add(key);
      };
      const locality = localityOf(project);
      const address = { tenantId, type: "PERMANENT", locality, ...(draft.landmark.trim().length > 1 ? { landmark: draft.landmark.trim() } : {}) };
      const base = () => ({ tenantId, clientAuditDetails: auditNow(), rowVersion: 1 });

      await step("household", () => create("/household/v1/_create", "Household", {
        ...base(), clientReferenceId: draft.id, memberCount: draft.members.length, address,
      }));
      for (const [index, member] of draft.members.entries()) {
        const [givenName, ...rest] = member.name.trim().split(/\s+/);
        const familyName = rest.join(" ");
        await step(member.id, () => create("/health-individual/v1/_create", "Individual", {
          ...base(), clientReferenceId: member.id, name: { givenName, ...(familyName.length > 1 ? { familyName } : {}) },
          gender: member.gender, dateOfBirth: birthDateFor(ageOf(member), now), address: [address],
        }));
        await step(member.linkId, () => create("/household/member/v1/_create", "HouseholdMember", {
          ...base(), clientReferenceId: member.linkId, householdClientReferenceId: draft.id, individualClientReferenceId: member.id, isHeadOfHousehold: index === 0,
        }));
        await step(member.beneficiaryId, () => create("/health-project/beneficiary/v1/_create", "ProjectBeneficiary", {
          ...base(), clientReferenceId: member.beneficiaryId, projectId: project.id, beneficiaryClientReferenceId: member.id, dateOfRegistration: now,
        }));
      }
    },

    /** One health-project task per person and campaign task, so each programme can report on its own. */
    async saveOutcome(project, member, step, outcome, now) {
      const given = outcome.status === GIVEN;
      const field = (key, value) => ({ key, value: String(value) });
      try {
        await create("/health-project/task/v1/_create", "Task", {
          clientReferenceId: outcome.id, tenantId, rowVersion: 1, projectId: project.id,
          projectBeneficiaryClientReferenceId: member.beneficiaryId, status: outcome.status,
          createdBy: user.uuid, createdDate: now, actualStartDate: now, actualEndDate: now,
          resources: given ? step.products.map((product, index) => ({
            clientReferenceId: outcome.resourceIds[index], tenantId, productVariantId: product.productVariantId, quantity: product.quantity ?? 1, isDelivered: true,
          })) : [],
          address: { tenantId, type: "PERMANENT", locality: localityOf(project) },
          additionalFields: { schema: "Task", version: 1, fields: [
            field("integratedTaskCode", step.task.code),
            field("cycleIndex", String(step.cycle).padStart(2, "0")),
            field("doseIndex", String(step.dose).padStart(2, "0")),
            field("deliveryStrategy", step.deliveryStrategy),
          ] },
          clientAuditDetails: auditNow(),
        });
      } catch (error) {
        if (!error.codes?.some((code) => code.startsWith("DUPLICATE"))) throw error;
      }
      // Same shape as describeRecord gives after a reload
      return { code: step.task.code, cycle: step.cycle, dose: step.dose, status: outcome.status, time: now };
    },
  };

  function localityOf(project) {
    return { code: project.address.boundary, name: boundaryName(project), tenantId };
  }
}

function groupBy(items, keyOf) {
  const groups = new Map();
  for (const item of items) {
    const key = keyOf(item);
    if (groups.has(key)) groups.get(key).push(item);
    else groups.set(key, [item]);
  }
  return groups;
}

export const ageOf = (member) => Number(member.years || 0) * 12 + Number(member.months || 0);
export const boundaryName = (project) => project.address?.locality?.name ?? project.address?.boundary ?? project.name;
