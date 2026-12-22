// Short signed tickets, so a scheduled run can ask for each absent person's own numbers. The format is the data service's (platform/access/data-service/README.md).
// Made only by the scheduler, for schedules of signed-in people, one per reader. Never made while answering a request, never returned, stored or logged.
import { createPrivateKey, randomUUID, sign } from "node:crypto";
import { readFileSync } from "node:fs";

const LASTS = 110; // seconds; the data service takes 120 at most
export function ticketMaker({ pem, kid }) {
  const key = createPrivateKey(pem), part = (x) => Buffer.from(JSON.stringify(x)).toString("base64url");
  return (p, run) => {
    if (!p.signedIn || !p.username || !p.rights) throw new Error("tickets are only for people from the sign-in service");
    const iat = Math.floor(Date.now() / 1000);
    const text = `${part({ alg: "EdDSA", typ: "acting+jwt", kid })}.${part({ iss: "share", aud: "campaign-data", sub: `${p.tenant}.${p.username}`, tenant: p.tenant, role: p.role, areas: p.rights.areas, campaigns: p.rights.campaigns, run, jti: randomUUID(), iat, exp: iat + LASTS })}`;
    return `${text}.${sign(null, Buffer.from(text), key).toString("base64url")}`;
  };
}
/** Null while tickets are off: then absent people are served the way they were before. */
export const loadTickets = ({ on, file, kid }) => on ? ticketMaker({ pem: readFileSync(file, "utf8"), kid }) : null;
