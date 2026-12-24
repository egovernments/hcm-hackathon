/**
 * Which HCM client the process uses.
 *
 * `live` when `HCM_URL`, `HCM_USERNAME` and `HCM_PASSWORD` are all present,
 * `fixture` otherwise — so the service runs, serves the web app and answers
 * `/api/duplicate/check` on a laptop with no credentials, which is the whole
 * point of having a fixture at all.
 *
 * `DASTAK_HCM_CLIENT=fixture` forces the fixture even when credentials exist.
 * There is deliberately no way to force `live` without credentials.
 */

import { FixtureHcmClient } from './fixture';
import { LiveHcmClient } from './live';
import type { HcmClient } from './client';

export * from './client';
export { clientRef, isDastakRef, DASTAK_PREFIX, REF_SUFFIX } from './refs';
export { FixtureHcmClient, FIXTURE_HOUSEHOLD } from './fixture';
export { LiveHcmClient, HCM_PATHS, metresToSearchRadiusKm, dateOfBirthFromAge } from './live';
export { symptomForReason, visitRefs, isDuplicate, CLOSED_HOUSEHOLD_MEMBER_COUNT } from './write';
export { distanceMetres } from './geo';
export { tenantBoundaryCode } from './boundary';
export { hcmHost } from './http';

let singleton: HcmClient | undefined;

/** Why the chosen client was chosen. `/api/health` reports this verbatim. */
export function hcmClientReason(): string {
  if ((process.env.DASTAK_HCM_CLIENT ?? '').toLowerCase() === 'fixture') {
    return 'fixture: forced by DASTAK_HCM_CLIENT';
  }
  const missing = (['HCM_URL', 'HCM_USERNAME', 'HCM_PASSWORD'] as const).filter(
    (key) => !process.env[key],
  );
  if (missing.length) return `fixture: ${missing.join(', ')} not set`;
  return 'live';
}

export function getHcmClient(): HcmClient {
  if (!singleton) {
    singleton = hcmClientReason() === 'live' ? new LiveHcmClient() : new FixtureHcmClient();
  }
  return singleton;
}

/** Test seam — the singleton would otherwise outlive an env change in-process. */
export function resetHcmClient(): void {
  singleton = undefined;
}
