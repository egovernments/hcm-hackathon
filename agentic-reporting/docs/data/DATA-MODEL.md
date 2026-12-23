# What data there is

For district officers: read "In plain words". For analysts: the rest.

**Source:** DIGIT's public code only. It was checked against the code, not against a running HCM.

## In plain words

A **campaign** is split into areas. Teams **register households** and the people in them, **enrol** the ones the campaign is for, then **visit** them. On each visit they give **items** (medicine or nets), or record why not. Some people have **side effects** or are **referred** to a health facility.

Around that: **supplies** move from warehouse to facility to distributor and get **counted**; **staff** are assigned, mark **attendance** and **sync** their phones; supervisors fill in **checklists**; people raise **complaints**. Before it all, a **microplan** and **population estimates** set the **targets**.

| Group | Things |
|---|---|
| People | Households, members, people, enrolments |
| Delivery | Visits, items given |
| Safety | Side effects, referrals, referrals seen at a facility |
| Supplies | Products, stock movements, stock counts |
| Team | Staff, attendance, phone syncs, team movements |
| Supervision | Checklists and answers, complaints |
| Plan | Campaigns, targets, microplan, population estimates |
| Places | Places, addresses, facilities |

Which of these work today is in `app/catalogue/catalogue.json` (`availability`). It is worked out from the live data, so it is not repeated here.

## How it links

```mermaid
erDiagram
  PROJECT ||--o{ PROJECT : "is split into"
  PROJECT ||--o{ PROJECT_TARGET : "aims for"
  PROJECT ||--|| PROJECT_ADDRESS : "covers"
  BOUNDARY_RELATIONSHIP ||--o{ BOUNDARY_RELATIONSHIP : "contains"
  BOUNDARY_RELATIONSHIP ||--o{ PROJECT_ADDRESS : "boundary = code"
  BOUNDARY_RELATIONSHIP ||--o{ ADDRESS : "localitycode = code"
  ADDRESS ||--o{ HOUSEHOLD : "addressid"
  HOUSEHOLD ||--o{ HOUSEHOLD_MEMBER : "has"
  INDIVIDUAL ||--o{ HOUSEHOLD_MEMBER : "is"
  PROJECT ||--o{ PROJECT_BENEFICIARY : "enrols"
  HOUSEHOLD |o--o{ PROJECT_BENEFICIARY : "bed nets: is enrolled"
  INDIVIDUAL |o--o{ PROJECT_BENEFICIARY : "SMC: is enrolled"
  PROJECT_BENEFICIARY ||--o{ PROJECT_TASK : "is visited"
  PROJECT_TASK ||--o{ TASK_RESOURCE : "gives"
  PRODUCT ||--o{ PRODUCT_VARIANT : "comes as"
  PRODUCT_VARIANT ||--o{ TASK_RESOURCE : "is given as"
  PROJECT_TASK ||--o{ SIDE_EFFECT : "is followed by"
  PROJECT_BENEFICIARY ||--o{ REFERRAL : "is referred"
  SIDE_EFFECT |o--o{ REFERRAL : "may cause"
  REFERRAL |o--o| HF_REFERRAL : "referralcode, if filled in"
  PROJECT ||--o{ PROJECT_FACILITY : "uses"
  FACILITY ||--o{ PROJECT_FACILITY : "takes part"
  FACILITY |o--o{ STOCK : "senderid or receiverid"
  PRODUCT_VARIANT ||--o{ STOCK : "moves"
  FACILITY ||--o{ STOCK_RECONCILIATION_LOG : "is counted at"
  PRODUCT_VARIANT ||--o{ STOCK_RECONCILIATION_LOG : "is counted"
  PROJECT ||--o{ PROJECT_STAFF : "is staffed by"
  EG_USER ||--o{ PROJECT_STAFF : "staffid = uuid"
  INDIVIDUAL |o--o| EG_USER : "useruuid"
  EG_WMS_ATTENDANCE_REGISTER ||--o{ EG_WMS_ATTENDANCE_LOG : "records"
  INDIVIDUAL ||--o{ EG_WMS_ATTENDANCE_LOG : "is marked"
  EG_SERVICE_DEFINITION ||--o{ EG_SERVICE : "is filled in as"
  EG_SERVICE ||--o{ EG_SERVICE_ATTRIBUTE_VALUE : "has answers"
  EG_PGR_SERVICE_V2 ||--|| EG_PGR_ADDRESS_V2 : "is about a place"
  PLAN_CONFIGURATION ||--o{ PLAN : "plans places"
  PLAN ||--o{ PLAN_RESOURCE : "needs"
```

The lines are **meanings, not database rules**: the health tables declare almost no foreign keys, so rows can point at nothing. Count the orphans first.

## Tables

`HCS` = [health-campaign-services at `7176989a`](https://github.com/egovernments/health-campaign-services/tree/7176989a28ae3932fbcd22562e2e7a22ab6754e7). Each file name is a migration in that service's `src/main/resources/db/migration/main/`. Later migrations in the same folder add columns.

| Table | One row is | Key and links | Source |
|---|---|---|---|
| `household` | a registered household | `id`; `addressid`; `numberofmembers`, `householdtype` | HCS [household](https://github.com/egovernments/health-campaign-services/tree/7176989a28ae3932fbcd22562e2e7a22ab6754e7/health-services/household/src/main/resources/db/migration/main) `V20221221165250` |
| `household_member` | a person in a household | `householdid`, `individualid`, `isheadofhousehold`. `id` was not guaranteed unique before Sept 2026 | same, `V20230117172150`, `V20260918120100` |
| `address` | a place on the map | `id`; `localitycode`, `latitude`, `longitude`, `locationaccuracy`. Four services each create it if missing | same, `V20221221172150` |
| `individual` | a person | `id`; `individualid` is a **different**, readable ID; `useruuid` for staff. Names and phones are personal data; phone is stored encrypted | HCS [individual](https://github.com/egovernments/health-campaign-services/tree/7176989a28ae3932fbcd22562e2e7a22ab6754e7/health-services/individual/src/main/resources/db/migration/main) `V20221227123000` |
| `project` | a campaign, or its share in one place | `parent`, `projecthierarchy` (dotted path of ids), `referenceid`, dates | HCS [project](https://github.com/egovernments/health-campaign-services/tree/7176989a28ae3932fbcd22562e2e7a22ab6754e7/health-services/project/src/main/resources/db/migration/main) `V20221202180100`, `V20230213…` |
| `project_address` | the place a project covers | `projectid`, `boundary`, `boundarytype` | same, `V20230213143700` |
| `project_target` | a target | `projectid`, `beneficiarytype` (HOUSEHOLD, INDIVIDUAL, PRODUCT), `totalno`, `targetno` | same, `V20230213143200` |
| `project_beneficiary` | an enrolment | `projectid`, `beneficiaryid` (household **or** person), `dateofregistration`, `tag` (voucher) | same, `V20221226150912` |
| `project_task` | a delivery visit | `projectbeneficiaryid`, `projectid`, `addressid`, `status`; cycle and dose in `additionaldetails` | same, `V20220103130700` |
| `task_resource` | a product line on a visit | `taskid`, `productvariantid`, `quantity`, `isdelivered`, `reasonifnotdelivered` | same, `V20230103161300` |
| `project_staff` | a person assigned to an area | `projectid`, `staffid` (user uuid), dates | same, `V20221208135800` |
| `project_facility` | a facility taking part | `projectid`, `facilityid` | same, `V20230224122200` |
| `user_action`, `user_location` | something done, or a position, on the phone | `projectid`, `boundarycode`, `action`, position. **Tracks people** | same, `V20240711175500`, `V20240711175300` |
| `facility` | a facility or store | `id`, `usage`, `ispermanent`, `storagecapacity` | HCS [facility](https://github.com/egovernments/health-campaign-services/tree/7176989a28ae3932fbcd22562e2e7a22ab6754e7/health-services/facility/src/main/resources/db/migration/main) `V20230221175400` |
| `product`, `product_variant` | a product; a pack of it | `product_variant.productid`, `sku`, `variation` | HCS [product](https://github.com/egovernments/health-campaign-services/tree/7176989a28ae3932fbcd22562e2e7a22ab6754e7/health-services/product/src/main/resources/db/migration/main) `V20221202171111`, `V20221202171300` |
| `stock` | one side of a movement | `senderid`, `receiverid` (facility **or** staff, see `sendertype`, `receivertype`), `transactiontype`, `transactionreason`, `quantity`, `dateofentry`, `waybillnumber`, `campaignnumber` | HCS [stock](https://github.com/egovernments/health-campaign-services/tree/7176989a28ae3932fbcd22562e2e7a22ab6754e7/health-services/stock/src/main/resources/db/migration/main) `V20230208113737` |
| `stock_reconciliation_log` | a stock count | `facilityid`, `productvariantid`, `calculatedcount`, `physicalrecordedcount` | same file |
| `side_effect` | a report of side effects | `taskid`, `projectbeneficiaryid`, `symptoms` (a list) | HCS [referralmanagement](https://github.com/egovernments/health-campaign-services/tree/7176989a28ae3932fbcd22562e2e7a22ab6754e7/health-services/referralmanagement/src/main/resources/db/migration/main) `V20231010120100` |
| `referral` | a person sent on | `projectbeneficiaryid`, `recipienttype`, `recipientid`, `sideeffectid`, `referralcode`. `projectid` only since Feb 2026 | same, `V20230928113400`, `V20260211164600` |
| `hf_referral` | a referred person seen at a facility | `projectfacilityid`, `referralcode`, `symptom` | same, `V20231214113400` |
| `eg_service`, `eg_service_attribute_value` | a filled-in checklist; one answer | `servicedefid`; answers join on `referenceid` (or `serviceclientreferenceid`) | HCS [service-request](https://github.com/egovernments/health-campaign-services/tree/7176989a28ae3932fbcd22562e2e7a22ab6754e7/core-services/service-request/src/main/resources/db/migration/main) `V20230221120036`, `V20230221133034` |
| `eg_pgr_service_v2`, `eg_pgr_address_v2` | a complaint; its place | `servicecode`, `applicationstatus`; address joins on `parentid` | HCS [pgr-services](https://github.com/egovernments/health-campaign-services/tree/7176989a28ae3932fbcd22562e2e7a22ab6754e7/core-services/pgr-services/src/main/resources/db/migration/main) `V20200717133931` |
| `plan_configuration`, `plan`, `plan_resource`, `plan_facility_linkage` | a microplan; one place in it; what it needs; facility served | `plan.locality`, `plan_resource.estimated_number`. Columns use `snake_case`, unlike the tables above | HCS [plan-service](https://github.com/egovernments/health-campaign-services/tree/7176989a28ae3932fbcd22562e2e7a22ab6754e7/health-services/plan-service/src/main/resources/db/migration/main) `V20240305113047` and earlier |
| `census`, `population_by_demographics` | a population estimate; its split | `boundary_code`, `total_population`, `effective_from`/`to` | HCS [census-service](https://github.com/egovernments/health-campaign-services/tree/7176989a28ae3932fbcd22562e2e7a22ab6754e7/health-services/census-service/src/main/resources/db/migration/main) `V20240925155908` |
| `eg_cm_campaign_details` | a campaign as set up in the console | `campaignnumber`, `projectid`, dates | HCS [project-factory](https://github.com/egovernments/health-campaign-services/blob/7176989a28ae3932fbcd22562e2e7a22ab6754e7/health-services/project-factory/migration/consolidated/final_schema.sql) `final_schema.sql` |
| `boundary`, `boundary_relationship`, `boundary_hierarchy` | a place; where it sits; the levels | `code`, `parent`, `ancestralmaterializedpath` | [Digit-Core boundary-service](https://github.com/egovernments/Digit-Core/tree/3b3d196cd2f7702634c09ffcc29288ad2a04a9b7/core-services/boundary-service/src/main/resources/db/migration/main) `V20230728110535`, `V20231025110679`, `V20231031120752` |
| `eg_wms_attendance_register`, `_attendee`, `_staff`, `_log` | a register; who is on it; who marks it; one in or out mark | `register_id`, `individual_id`, `time`, `event_type`, `status` | [DIGIT-Works attendance](https://github.com/egovernments/DIGIT-Works/tree/04292c64337354bee688522454e0b8922664ebdc/backend/attendance/src/main/resources/db/migration/main) `V20221122105730`, `V20221130172200` |
| `eg_user` | a login | `uuid`. Personal data: never report from it | [Digit-Core egov-user](https://github.com/egovernments/Digit-Core/tree/3b3d196cd2f7702634c09ffcc29288ad2a04a9b7/core-services/egov-user/src/main/resources/db/migration/ddl) `V20170223150524` |

**There is no sync table.** DIGIT's dashboards work out who synced from the records that arrived ([config](https://github.com/egovernments/health-campaign-config/blob/ac324e16c69159a58f02701bd7bc472284981f79/egov-indexer/project-task-indexer.yml), index `user-sync-index-v1`). So a person who worked nothing and a person whose phone never synced look the same.

### Fixed values

- **Visit result** (`project_task.status`): ADMINISTRATION_SUCCESS, ADMINISTRATION_FAILED, NOT_ADMINISTERED, BENEFICIARY_REFUSED, BENEFICIARY_ABSENT, BENEFICIARY_REFERRED, BENEFICIARY_MIGRATED, BENEFICIARY_DIED, INELIGIBLE, CLOSED_HOUSEHOLD, DELIVERED, VISITED, VACCINATED_ELSEWHERE ([TaskStatus.java](https://github.com/egovernments/health-campaign-services/blob/7176989a28ae3932fbcd22562e2e7a22ab6754e7/health-services/libraries/health-services-models/src/main/java/org/egov/common/models/project/TaskStatus.java)). The column itself is free text.
- **Stock movement:** RECEIVED, DISPATCHED. **Reason:** RECEIVED, RETURNED, LOST_IN_STORAGE, LOST_IN_TRANSIT, DAMAGED_IN_STORAGE, DAMAGED_IN_TRANSIT ([models/stock](https://github.com/egovernments/health-campaign-services/tree/7176989a28ae3932fbcd22562e2e7a22ab6754e7/health-services/libraries/health-services-models/src/main/java/org/egov/common/models/stock)).

### Elasticsearch

DIGIT's own dashboards read Elasticsearch, not Postgres. A service called the transformer copies each record there with its place names, role and sync time added. We don't know whether the hackathon offers it.

- **Index names** come from the [v2.2 demo config](https://github.com/egovernments/health-campaign-config/tree/ac324e16c69159a58f02701bd7bc472284981f79/egov-indexer), and are in the catalogue as `source.elasticsearch`. The demo adds `demo-` in front.
- **Shapes:** `master` has only five simple ones ([models/downstream](https://github.com/egovernments/health-campaign-services/tree/7176989a28ae3932fbcd22562e2e7a22ab6754e7/health-services/transformer/src/main/java/org/egov/transformer/models/downstream)). A [newer branch](https://github.com/egovernments/health-campaign-services/tree/6540137ca853ef58f8daef6c26f738fbd4b86a13/health-services/transformer/src/main/java/org/egov/transformer/models/downstream) has 16, including attendance, referrals and stock counts. Deployments seem to run branches, so expect differences.
- In the visit index, one document is one **product line**, not one visit. It also holds names (`nameOfUser`, `userName`).

### ClickHouse

**Unknown until we log in.** We found no ClickHouse schema in the public repos or docs we searched. Every `source.clickhouse` in the catalogue is `null` on purpose.

## Pitfalls

| Trap | What goes wrong | What to do |
|---|---|---|
| **Two clocks** | `createdtime` is when the record reached the server; `clientcreatedtime` is when the work was done ([transformer](https://github.com/egovernments/health-campaign-services/blob/6540137ca853ef58f8daef6c26f738fbd4b86a13/health-services/transformer/src/main/java/org/egov/transformer/transformationservice/ProjectTaskTransformationService.java)). Using the first makes a late sync look like a busy day | Progress by `clientcreatedtime`, falling back to `createdtime`. Sync delay is the difference. Phone clocks can be wrong: flag times after arrival or outside the campaign |
| **Epoch times** | Times are milliseconds since 1970, in UTC | Divide by 1000, then convert to the campaign's own time zone before cutting into days |
| **Soft deletes** | Deleted rows stay, with `isdeleted = true`. Checklists have no such column; complaints use `active` | Filter every table in the join, not just the first |
| **Fan-out** | Joining visits to items, or households to members, repeats rows and inflates counts | Count at the row's own grain, or count distinct. Lenspack refuses these on purpose |
| **SMC has many visits per child** | One per cycle, and possibly per dose | "Children treated" is distinct enrolments **per cycle**. Cycle and dose sit in `additionaldetails` (`cycleIndex`, `doseIndex`) as text such as `"01"` |
| **Enrolled household or child** | `beneficiaryid` points to a household for bed nets and a person for SMC | Read the project type first. Never join to both |
| **Targets repeat at each level** | A state's target already includes its districts, so adding all rows counts it several times | Add up one `boundarytype` only. Never average percentages |
| **Duplicates** | `clientreferenceid` stops the same record being saved twice. It does not stop one household being registered twice | Look for the same place, position, size and head, or the same enrolment, cycle and dose |
| **Two sets of keys** | Records made offline link by `…clientreferenceid`; the server `id` can be empty | Join on `id`, then on the client reference, and count what is left over |
| **Stock has two sides** | A transfer can be one DISPATCHED row and one RECEIVED row. Adding both doubles it | Take one store's view: received in, minus sent out |
| **Senders can be people** | `senderid` and `receiverid` may be a staff ID | Check `sendertype` and `receivertype`; show a code |
| **Places** | A record has only the lowest place code, and level names differ by country | Climb with `ancestralmaterializedpath`. Keep the names configurable |
| **Spelling variants of places** | One place typed in two ways becomes two places in a report | Group by place code, never by typed name. Rules in [DEFINITIONS.md](DEFINITIONS.md#place-names) |
| **Missing is not zero** | A facility with no records is simply absent | Start from the list of facilities or places, then attach the records |
| **Ages** | Birth dates are often estimated. Age today is not age at the visit | Work out age on the visit date |
| **Free text and personal data** | Checklist answers, comments, complaint details and `additionaldetails` can hold names | Never show them raw |
| **Small groups** | "1 death in this community" can identify a family | Hold small counts back for partners |

## First-login checks

Read-only, in this order. Nothing here selects names, phones or free text.

### Questions for the organisers

1. Is ClickHouse a copy of Postgres, a flattened model, or both? How often is it refreshed, and from what?
2. Which release and which transformer branch does the data come from? Is Elasticsearch offered?
3. Which campaigns, countries and dates are included? Are they finished, and were they altered to hide identities?
4. For SMC, is each day's dose a separate visit, or only the first?
5. Are targets in `project_target`, in the microplan, or in a file? At which place level?
6. Which rows are test data, and which staff accounts are testers?
7. What is the time zone? Which role and area limits must we apply?
8. Is there an official list of indicators to match?

### Postgres

```sql
SELECT version(), current_user, current_schema(), current_setting('TimeZone');
-- one schema per tenant is common
SELECT schemaname, relname, n_live_tup FROM pg_stat_user_tables ORDER BY n_live_tup DESC;
SELECT table_schema, table_name, column_name, data_type FROM information_schema.columns
 WHERE table_schema NOT IN ('pg_catalog', 'information_schema') ORDER BY 1, 2, ordinal_position;
SELECT version, script, success FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 20; -- the name may differ per service

-- which visit results are used, and what a visit is to
SELECT status, count(*), count(*) FILTER (WHERE isdeleted) AS deleted FROM project_task GROUP BY 1 ORDER BY 2 DESC;
SELECT count(*) AS enrolments, count(h.id) AS households, count(i.id) AS people FROM project_beneficiary b
  LEFT JOIN household h ON h.id = b.beneficiaryid LEFT JOIN individual i ON i.id = b.beneficiaryid;
-- cycle and dose. additionaldetails usually holds {"fields":[{"key","value"}]}
SELECT f->>'key' AS key, count(*) FROM project_task, jsonb_array_elements(CASE WHEN jsonb_typeof(additionaldetails->'fields') = 'array' THEN additionaldetails->'fields' ELSE '[]' END) f GROUP BY 1 ORDER BY 2 DESC;
-- the two clocks, in hours
SELECT count(*) FILTER (WHERE clientcreatedtime IS NULL) AS no_phone_time, count(*) FILTER (WHERE clientcreatedtime > createdtime) AS phone_ahead,
  percentile_cont(ARRAY[0.5, 0.9]) WITHIN GROUP (ORDER BY (createdtime - clientcreatedtime) / 3600000.0) FROM project_task;
-- links that lead nowhere
SELECT count(*) FILTER (WHERE t.projectbeneficiaryid IS NULL) AS no_id, count(*) FILTER (WHERE b.id IS NULL) AS no_match FROM project_task t LEFT JOIN project_beneficiary b ON b.id = t.projectbeneficiaryid;
-- targets by level
SELECT a.boundarytype, t.beneficiarytype, count(*), sum(t.targetno) FROM project_target t JOIN project_address a ON a.projectid = t.projectid WHERE NOT coalesce(t.isdeleted, false) GROUP BY 1, 2;
-- the place levels
SELECT hierarchytype, boundarytype, count(*) FROM boundary_relationship GROUP BY 1, 2 ORDER BY 1, 3;
-- stock: which kinds of sender and receiver
SELECT transactiontype, transactionreason, sendertype, receivertype, count(*), sum(quantity) FROM stock WHERE NOT isdeleted GROUP BY 1, 2, 3, 4;
```

### ClickHouse

```sql
SELECT version(), currentUser(), currentDatabase(), timezone();
SELECT database, name, engine, total_rows, sorting_key, partition_key FROM system.tables WHERE database NOT IN ('system', 'INFORMATION_SCHEMA', 'information_schema') ORDER BY total_rows DESC;
SELECT database, table, name, type, comment FROM system.columns WHERE database NOT IN ('system', 'INFORMATION_SCHEMA', 'information_schema') ORDER BY 1, 2, position;
SHOW GRANTS;
```

Then `SHOW CREATE TABLE` on each large table. Two things to look for:

- **`ReplacingMergeTree`:** old versions of a row stay until ClickHouse merges them. Count with `FINAL`, or take the latest version per key. Also check for a deleted marker.
- **Flattened tables:** find what one row is (`count()` against `uniqExact(<id>)`) before adding anything up.

After that: compare row counts per table and per campaign between the two databases, fill in `source.clickhouse`, and rerun `node app/catalogue/build.mjs`.
