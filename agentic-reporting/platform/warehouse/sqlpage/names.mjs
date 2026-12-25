/** Tokens made for the SQL page, or for ClickHouse itself (desktop tools, by device sign-in). `tests` only while the demo test client exists. */
export const AUDIENCES = ["sql", "clickhouse", ...(process.env.ALLOW_TEST_TOKENS === "yes" ? ["tests"] : [])];
/** The ClickHouse user of a person. platform/access makes these users, with the same rule for the name. */
export const chUser = (p) => `hcm_${p.tenant.toLowerCase()}_${p.username}`;
/** The same person's temporary account in test/people.test.mjs. Only accepted while ALLOW_TEST_TOKENS is on. */
export const testUser = (p) => `test_person_${p.tenant.toLowerCase()}_${p.username}`;
