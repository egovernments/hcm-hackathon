/** Colleagues, found in HCM's employee service. Only their codes and user ids are kept. */
import { RA } from "../../configs/reportAssistant/keys";

const same = (one, other) => String(one).toLowerCase() === String(other).toLowerCase();

/** Which of the codes belong to someone a report can be sent to, and which do not. */
export const matchPeople = (codes, employees) => {
  const idOf = (code) => {
    const user = employees.find((employee) => same(employee.code, code))?.user;
    return user?.userServiceUuid || user?.uuid;
  };
  const people = codes.filter((code, index) => codes.findIndex((other) => same(other, code)) === index).map((code) => ({ code, id: idOf(code) }));
  return { found: people.filter(({ id }) => id), unknown: people.filter(({ id }) => !id).map(({ code }) => code) };
};

const findUsers = async (tenantId, codes) => {
  const path = window.globalConfigs?.getConfig("HRMS_CONTEXT_PATH") || "health-hrms";
  const { Employees = [] } = await window.Digit.CustomService.getResponse({
    url: `/${path}/employees/_search`,
    params: { tenantId, codes: codes.join(",") },
    body: {},
  });
  return matchPeople(codes, Employees);
};

/** Sends a report to colleagues and tells, by employee code, who got it, who did not and who is not known. */
export const shareWith = async (client, tenantId, runId, codes, find = findUsers) => {
  const { found, unknown } = await find(tenantId, codes);
  if (!found.length) return { sent: [], failed: [], unknown };
  const { share } = await client.share(
    tenantId,
    runId,
    found.map(({ id }) => id),
  );
  const got = (person) => share.recipients.some(({ userId, status }) => same(userId, person.id) && status === "SENT");
  const codesOf = (people) => people.map(({ code }) => code);
  return { sent: codesOf(found.filter(got)), failed: codesOf(found.filter((person) => !got(person))), unknown };
};

/** The result of sharing in words, one line per thing to know. */
export const shareLines = ({ sent, failed, unknown }, t) => {
  if (!sent.length && !failed.length) return [t(RA.SHARE_NONE_FOUND)];
  const names = failed.join(", ");
  const delivery = () => {
    if (!failed.length) return t(RA.SHARED_NOTICE);
    if (!sent.length) return t(RA.SHARE_FAILED).replace("{names}", names);
    return t(RA.SHARE_PARTIAL)
      .replace("{sent}", sent.length)
      .replace("{total}", sent.length + failed.length)
      .replace("{names}", names);
  };
  return [delivery(), ...(unknown.length ? [t(RA.SHARE_UNKNOWN).replace("{codes}", unknown.join(", "))] : [])];
};
