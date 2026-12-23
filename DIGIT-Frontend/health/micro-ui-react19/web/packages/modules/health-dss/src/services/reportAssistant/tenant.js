/**
 * The tenant whose reports are asked for. Normally the signed-in user's. A deployment can name
 * another with the `REPORT_TENANT_ID` setting in its global config, for a demo where sign-in and
 * data sit in different tenants. The server must still check that the user may see that tenant.
 */
export const reportTenant = (globalConfigs, loginTenant) => globalConfigs?.getConfig("REPORT_TENANT_ID") || loginTenant;
