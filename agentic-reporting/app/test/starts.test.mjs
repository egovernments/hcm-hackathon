// scripts/lib/starts.mjs: has the campaign started in a place without records? The made-up answers are for one facility in cycle 3 only.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { addStarts } from "../scripts/lib/starts.mjs";
import { open } from "./small.mjs";

const HERE = "Fliezu Primary Health Centre", db = await open();
after(() => db.close());
// [facility, community, cycle, records, target, treated where there is a target]
const PLACES = [[HERE, "Tovidor", "Cycle 3", 0, 100, 0], [HERE, "Village A", "Cycle 3", 0, 50, 0], [HERE, "Village B", "Cycle 3", 4, 40, 3], [HERE, "Village A", "Cycle 2", 0, 30, 0], ["Other", "Village C", "Cycle 3", 0, 20, 0], ["Other", "Village D", "Cycle 3", 12, null, 0]];
const cycleid = (c) => `SMC-C${c.at(-1)}`, key = ([, community, cycle]) => `${community}/${cycleid(cycle)}`;
await db.table("campaign_cycle", "id VARCHAR, startdate DATE", [["SMC-C2", "2026-07-30"], ["SMC-C3", "2026-08-27"]]);
await db.table("fact_sync_cycle", "id VARCHAR, distributor VARCHAR, cycleid VARCHAR, cycle VARCHAR, facility VARCHAR, community VARCHAR, records INTEGER", PLACES.map((p) => [key(p), `CDD-${p[1]}`, cycleid(p[2]), p[2], p[0], p[1], p[3]]));
await db.table("fact_performance", "id VARCHAR, facility VARCHAR, community VARCHAR, cycleid VARCHAR, target INTEGER, cov_treated INTEGER", PLACES.map((p) => [key(p), p[0], p[1], cycleid(p[2]), p[4], p[5]]));
await addStarts(db);

test("each community gets its reason, and nobody else is called not started", async () => assert.deepEqual(await db.list("SELECT id, start_date, start_moved_to, first_login, logins_known, place_state FROM fact_sync_cycle ORDER BY id"), [
  "Tovidor/SMC-C3 | 2026-08-27 | 2026-09-05 | - | true | Postponed", "Village A/SMC-C2 | 2026-07-30 | - | 2026-07-30 | true | Started, no data synced yet", "Village A/SMC-C3 | 2026-08-27 | - | - | true | Not started yet, as far as we can tell",
  "Village B/SMC-C3 | 2026-08-27 | - | 2026-08-27 | true | Started, with data", "Village C/SMC-C3 | 2026-08-27 | - | 2026-08-27 | true | Started, no data synced yet", "Village D/SMC-C3 | 2026-08-27 | - | 2026-08-27 | true | Started, with data"]));

test("only postponed and not started places leave the target; a silent place stays in", async () => assert.deepEqual(await db.list("SELECT id, target, target_where_started, treated_where_started FROM fact_performance ORDER BY id"), [
  "Tovidor/SMC-C3 | 100 | 0 | 0", "Village A/SMC-C2 | 30 | 30 | 0", "Village A/SMC-C3 | 50 | 0 | 0", "Village B/SMC-C3 | 40 | 40 | 3", "Village C/SMC-C3 | 20 | 20 | 0", "Village D/SMC-C3 | - | - | 0"]));
