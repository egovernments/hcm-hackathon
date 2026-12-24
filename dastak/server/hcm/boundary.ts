/**
 * The tenant's own boundary: every household Dastak writes is filed under it,
 * and the duplicate check always searches it.
 *
 * Typed here rather than on `TenantConfig`, the same way `brain/config.ts`
 * reads its extra keys.
 */

import { loadTenantConfig, type TenantConfig } from '../../config';

export function tenantBoundaryCode(tenantId?: string): string | undefined {
  return (loadTenantConfig(tenantId) as TenantConfig & { boundaryCode?: string }).boundaryCode;
}
