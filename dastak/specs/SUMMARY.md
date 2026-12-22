# HCM mapping for Dastak

What Dastak has to call, send and read to turn a spoken doorstep visit into HCM
records, with a citation for every claim.

Everything below was read from the source in this repo snapshot. Paths are
repo-relative. `HCS` abbreviates `health-campaign-services/health-services`,
and `models/` abbreviates
`HCS/libraries/health-services-models/src/main/java/org/egov/common/models`.

Two warnings that apply throughout:

1. **The checked-in OpenAPI contracts under `health-campaign-services/docs/`
   are stale.** They disagree with the Java models in several places that
   matter to us — `Task.status` is documented as free-text MDMS data but is a
   closed Java enum; `household.yml` omits `householdType`. Trust the models.
2. **Several validations are off by default**, gated on
   `project.relationship.validation` (`false` at
   `HCS/project/src/main/resources/application.properties:194`) and
   `household.member.relationship.validation` (`false` at
   `HCS/household/src/main/java/org/egov/household/config/HouseholdMemberConfiguration.java:46-47`).
   The sandbox may set them either way, so Dastak must send payloads that are
   valid under the *strict* reading.

---

## a. Auth — getting a token for tenant `kb`

**Caveat on this whole section:** the `egov-user` service source is **not in
this snapshot** (`health-campaign-services/core-services/` holds only
`beneficiary-idgen`, `dashboard-analytics`, `egov-hrms`,
`egov-survey-services`, `inbox`, `pgr-services`, `service-request`). The
endpoint below is reconstructed from four independent clients in the repo that
all agree. Treat it as high-confidence, not verified against the server.

### The token call

```
POST {HCM_URL}/user/oauth/token
Content-Type: application/x-www-form-urlencoded
Authorization: Basic ZWdvdi11c2VyLWNsaWVudDo=
```
```
username=<HCM_USERNAME>&password=<HCM_PASSWORD>&userType=EMPLOYEE
&tenantId=kb&scope=read&grant_type=password
```

- Path: `DIGIT-UI-LIBRARIES/react/libraries/src/services/atoms/urls.js:30`;
  `DIGIT-Frontend-core/micro-ui/web/packages/modules/core/src/pages/employee/Login/login.js:205`.
- Form encoding and the Basic header:
  `health-campaign-field-worker-app/apps/health_campaign_field_worker_app/lib/data/repositories/remote/auth.dart:16-18`.
- That Basic value decodes to **`egov-user-client:`** — client id
  `egov-user-client`, **empty secret**. The client id is also a constant at
  `HCS/libraries/health-services-common/src/main/java/org/egov/common/models/user/UserServiceConstants.java:52`.
- Field names and their defaults come from the Flutter `LoginModel`
  (`.../lib/models/auth/auth_model.dart:32-44`): `userType` defaults to
  `EMPLOYEE`, `scope` to `read`, `grant_type` to `password`.
- The endpoint is **unauthenticated at the gateway** — it is first in the
  zuul open-endpoints whitelist
  (`health-campaign-devops/deploy-as-code/helm/charts/core-services/zuul/values.yaml:50`).

A field worker is an **`EMPLOYEE`**
(`auth_model.dart:36`; `login.js:405`). `UserType` is
`CITIZEN | EMPLOYEE | SYSTEM | BUSINESS`
(`HCS/libraries/health-services-common/.../models/user/UserType.java:45`).
Employee OTP is off in the committed health envs
(`employee-otp-enabled: "false"`,
`health-campaign-devops/deploy-as-code/helm/environments/health-demo.yaml:238`),
so `grant_type=password` is enough.

### The response

`{ access_token, token_type, refresh_token, expires_in, UserRequest }`
(`auth_model.dart:7-18`). `UserRequest` carries `id`, **`uuid`**, `userName`,
`name`, `mobileNumber`, `emailId`, `tenantId`, `roles[]` (`:47-65`), where
each role is `{ name, code, tenantId }` (`:68-77`).

**Keep `UserRequest.uuid`.** It is the single most important value in the
response — see below. Token lifetimes in the committed env are 7 days access,
14 days refresh (`health-demo.yaml:239-240`).

### The RequestInfo envelope

Every HCM POST body carries `RequestInfo` as a **top-level sibling** of the
entity key — capital R, `@JsonProperty("RequestInfo")` on every wrapper
(`models/household/HouseholdRequest.java:27`, `models/individual/IndividualRequest.java:26`,
`models/project/TaskRequest.java:27`, …). The 11 fields are `apiId`, `ver`,
`ts`, `action`, `did`, `key`, `msgId`, `authToken`, `correlationId`,
`plainAccessRequest`, `userInfo`
(`health-campaign-services/docs/health-api-specs/contracts/registries/household.yml:698-723`;
mirrored in Java at
`health-campaign-services/core-services/inbox/src/main/java/org/egov/inbox/web/model/RequestInfo.java:6-16`).

**Only the whole object is `@NotNull`** — no individual field inside
`RequestInfo` carries a validation annotation anywhere in this repo.

**But `userInfo.uuid` is mandatory in practice.** Household, individual and
project all dereference it without a null guard, so omitting it is a 500, not
a validation error:

- `CommonUtils.java:135-144` (`getAuditDetailsForCreate`), and again at :477, :525, :867
- `HCS/household/.../service/HouseholdEnrichmentService.java:83-84`
- `HCS/project/.../service/enrichment/ProjectTaskEnrichmentService.java`
- `HCS/individual/.../service/EnrichmentService.java` — six unguarded dereferences

(`worker-registry` and `referralmanagement` *do* null-guard and fall back to
`"system"`; the three services Dastak needs do not.)

So Dastak must populate `userInfo` verbatim from the login response's
`UserRequest`, **adding `type: "EMPLOYEE"`** — which `UserRequest` does not
return but the individual service's ABAC path reads
(`HCS/individual/.../util/EncryptionDecryptionUtil.java:140-147`).

Recommended envelope:

```json
{
  "RequestInfo": {
    "apiId": "hcm",
    "ver": ".01",
    "ts": 1766390400000,
    "action": "_create",
    "did": "1",
    "key": "1",
    "msgId": "1766390400000|en_IN",
    "authToken": "<access_token>",
    "userInfo": {
      "id": 123,
      "uuid": "<UserRequest.uuid>",
      "userName": "<HCM_USERNAME>",
      "name": "Field Worker",
      "type": "EMPLOYEE",
      "tenantId": "kb",
      "roles": [{ "id": 1, "name": "Distributor", "code": "DISTRIBUTOR", "tenantId": "kb" }]
    }
  },
  "Household": { "...": "..." }
}
```

(`apiId` is overwritten by the server on bulk endpoints anyway —
`HouseholdApiController.java:82,123,143,176,199,246`.)

### Where tenantId goes — three places, all of them

1. **NOT in `RequestInfo`.** There is no `tenantId` field on it
   (`household.yml:698-723`). The Flutter app sets one regardless
   (`.../models/request_info/request_info_model.dart:32`) and it is silently
   dropped — every wrapper is `@JsonIgnoreProperties(ignoreUnknown = true)`.
   `RequestInfo.userInfo.tenantId` *is* real and *is* read on the individual
   update path (`IndividualService.java:254`).
2. **As a query parameter** on every search and every bulk write, alongside
   `limit` and `offset`, all three `@NotNull`
   (`models/core/URLParams.java:22-61`; bound via `@ModelAttribute` at
   `HouseholdApiController.java:101,208`, `IndividualApiController.java:129`,
   `ProjectApiController.java:405`).
3. **Inside the entity**, `@NotNull @Size(2,1000)`
   (`models/core/EgovModel.java:27-30`) — and on nested `Address` objects too.

### Roles

Known role codes the app recognises
(`health-campaign-field-worker-app/.../lib/models/entities/roles_type.dart:5-17`):
`WAREHOUSE_MANAGER`, `DISTRIBUTOR`, `HEALTH_FACILITY_WORKER`,
`DISTRICT_SUPERVISOR`, `FIELD_SUPERVISOR`, `SUPERUSER`, `REGISTRAR`,
`TEAM_SUPERVISOR`, `HEALTH_FACILITY_SUPERVISOR`, `COMMUNITY_DISTRIBUTOR`.

**Only one role check exists in service code**: `COMMUNITY_CREATOR` is needed
to create a `COMMUNITY` household (`HCommunityValidator.java:43-56`). Everything
else is enforced at the zuul gateway, whose role→action mapping
(`ACCESSCONTROL-ROLEACTIONS`) is **not in this repo**. So the roles actually
required to call `/household/v1/_create` and friends are unknown here — see
the open questions.

### Practical notes for Dastak

- Prefer the **non-bulk** endpoints. Bulk endpoints are fire-and-forget: they
  push to Kafka and return `202` with only a `ResponseInfo` — no entity, no
  per-record errors (`HouseholdApiController.java:80-87`;
  `ProjectApiController.java:392-400`). A voice readback needs to know whether
  the write actually succeeded.
- Non-bulk endpoints also return `202`, but with the persisted entity
  including its server-generated `id` (`HouseholdApiController.java:161-171`).
  **Do not treat 202 as "accepted, result unknown" on these** — the entity is
  in the body.

---

## b. Create endpoints: household, household member, individual

Common base classes: every registry entity extends `EgovOfflineModel` →
`EgovModel` (`models/core/EgovModel.java`, `models/core/EgovOfflineModel.java`).
That gives every entity `id`, `tenantId` (`@NotNull`, 2–1000 chars,
`EgovModel.java:27-30`), `source`, `rowVersion`, `applicationId`, `hasErrors`,
`additionalFields`, `auditDetails`, `clientReferenceId` (`@Size(2,64)`,
`EgovOfflineModel.java:19-21`) and `clientAuditDetails`.

**Server-generated on every create** — never send these. `CommonUtils.enrichForCreate`
(`HCS/libraries/health-services-common/src/main/java/org/egov/common/utils/CommonUtils.java:354-372`)
overwrites `id` (:364), sets `auditDetails` from `RequestInfo.userInfo.uuid`
(:365, :135-144), forces `rowVersion = 1` (:366-369) and `isDeleted = false`
(:370). `RequestInfo.userInfo.uuid` is therefore effectively mandatory on every
call — it is dereferenced unconditionally at `CommonUtils.java:139`.

### Household

| | |
|---|---|
| Create | `POST /household/v1/_create` (`HCS/household/.../web/controllers/HouseholdApiController.java:161-162`) |
| Bulk | `POST /household/v1/bulk/_create` (`:173-174`) — **async**, pushes to Kafka and returns 202 with only `ResponseInfo` (`:176-182`) |
| Returns | 202 + `HouseholdResponse` (`:170`) |
| Wrapper | `HouseholdRequest { RequestInfo @NotNull, Household @NotNull }` (`models/household/HouseholdRequest.java:27-35`) |

`Household` (`models/household/Household.java`):

| Field | Type | Required | Cite |
|---|---|---|---|
| `tenantId` | String | **yes** `@NotNull` | `EgovModel.java:27-30` |
| `memberCount` | Integer | **yes** `@NotNull` | `Household.java:28-31` |
| `householdType` | `FAMILY` \| `COMMUNITY` \| `OTHER` | no | `Household.java:37-38`; enum `HouseHoldType.java:9-13` |
| `address` | Address | no, but see below | `Household.java:33-35` |
| `clientReferenceId` | String | not by annotation; **yes in practice** | `EgovOfflineModel.java:19-21` |

`Address` (`models/household/Address.java`, the class is `@Deprecated` at :28
but is still the live model): `tenantId` `@NotNull` (:39-42), `latitude`
`@DecimalMin(-90) @DecimalMax(90)` (:48-51), `longitude` ±180 (:53-56),
`locationAccuracy` `@DecimalMin(0)` (:58-60), `type`
`PERMANENT|CORRESPONDENCE|OTHER` (:62-63), `doorNo`, `addressLine1/2`,
`landmark`, `city`, `pincode`, `buildingName`, `street` (:44-91), and
`locality` as a `Boundary` whose `code` is `@NotNull`
(`models/core/Boundary.java:30-32`).

**Validators run on create** (`HCS/household/.../service/HouseholdService.java:56-60`):

- `HExistentEntityValidator` — `clientReferenceId` duplicated in-batch or
  already in the DB → `DUPLICATE_ENTITY`
  (`validators/household/HExistentEntityValidator.java:77-107`). Unknown tenant
  → `TENANT_ID_INVALID` (:108-113).
- `HBoundaryValidator` — `address.locality.code` must exist in the boundary
  service for the tenant → `NON_EXISTENT_ENTITY`
  (`validators/household/HBoundaryValidator.java:105-115`). If the boundary
  service errors, **the whole request fails** (:117-121).
- `HCommunityValidator` — `householdType == COMMUNITY` requires the caller to
  hold role `COMMUNITY_CREATOR` → `COMMUNITY_USER_ACCESS_DENIED`
  (`validators/household/HCommunityValidator.java:37-56`;
  `HCS/household/src/main/resources/application.properties:111`).

`id` comes from the **idgen service**, format `household.id`
(`service/HouseholdEnrichmentService.java:41-46`;
`application.properties:56`). `address.id` is a server UUID (:49-56).

`clientReferenceId` is **client-generated** — no server-side setter exists
anywhere in the household or individual service. The DB column is `UNIQUE` but
nullable
(`HCS/household/src/main/resources/db/migration/main/V20221221165250__household_household_create_ddl.sql:16`).
Dastak must generate it, because it is the only key a member record can use to
point at a household that has no server `id` yet.

### Household member

| | |
|---|---|
| Create | `POST /household/member/v1/_create` (`HouseholdApiController.java:89-90`) — same controller, same `/household` context path |
| Wrapper | `HouseholdMemberRequest { RequestInfo, HouseholdMember }` (`models/household/HouseholdMemberRequest.java:25-33`) |

`HouseholdMember` (`models/household/HouseholdMember.java`): `householdId`
(:31-33), `householdClientReferenceId` (:35-37), `individualId` (:39-41),
`individualClientReferenceId` (:43-45), `isHeadOfHousehold` Boolean default
`false` (:47-48), `memberRelationships` (:50-52). **None of the four link
fields carries `@NotNull`** — the requirement is enforced by a validator
instead.

**`clientReferenceId` is mandatory here**, unlike household and individual:
`HmRequiredLinkValidator` rejects a blank one with `REQUIRED_LINK_MISSING`
(`household/member/validators/HmRequiredLinkValidator.java:37,42-66`). The
code comment explains why — a null value passes the API but violates a
`NOT NULL` column later and silently kills the whole persister batch (:25-27;
column at `V20231103055800__household_member_clientrefid_ddl.sql:2`).

The same validator requires **at least one of** `householdId` /
`householdClientReferenceId`, and **at least one of** `individualId` /
`individualClientReferenceId` (:47-54).

**Head-of-household rules** (`HmHouseholdHeadValidator`) — these bite:

- More than one head in a request → `HOUSEHOLD_HAS_MORE_THAN_ONE_HEAD` (:78-90).
- No head in the request **and** none in the DB → `HOUSEHOLD_DOES_NOT_HAVE_A_HEAD`
  (:97-109). **So the first member Dastak creates for a new household must have
  `isHeadOfHousehold: true`.**
- Demoting the existing head without a replacement →
  `HOUSEHOLD_HEAD_CANNOT_BE_UNASSIGNED` (:112-129).

`memberRelationships[].relationshipType` is validated against MDMS master
`HCM.HOUSEHOLD_MEMBER_RELATIONSHIP_TYPES`
(`HmRelationshipTypeValidator.java:41-43,90-107`), and a missing master fails
the whole request (:84-86). **Dastak should omit `memberRelationships` until
the real code list for `kb` is known** — the spoken "relationship" in
`VisitIndividual.relationship` is free text and will not match.

### Individual

| | |
|---|---|
| Create | `POST /individual/v1/_create` (`HCS/individual/.../web/controllers/IndividualApiController.java:62-63`) |
| Bulk | `POST /individual/v1/bulk/_create` (:76-77), with a non-standard `?synchronous=true` mode that processes inline and returns per-row errors (:80-118) |
| Wrapper | `IndividualRequest { RequestInfo, Individual }` (`models/individual/IndividualRequest.java:26-34`) |

`Individual` (`models/individual/Individual.java`) — bean validation requires
only `tenantId` (`EgovModel.java:28`) and `name` `@NotNull` (:45-48). Note
that `Name` itself has **no required sub-field**: `givenName`, `familyName`
and `otherNames` are all just `@Size`-constrained
(`models/individual/Name.java:24-43`), so `"name": {}` technically passes.
Dastak should still always send `givenName` — a nameless individual is useless
to the campaign.

Other fields we care about: `dateOfBirth` (`java.util.Date`, wire format
`dd/MM/yyyy` via `@JsonFormat`, :50-52), `gender` enum
`MALE|FEMALE|OTHER|TRANSGENDER`, **case-sensitive**
(`models/individual/Gender.java:13-19,36`), `relationship` free String
`@Size(1,100)` (:87-89), `address` list `@Size(max=3)` where each entry's
`type` is `@NotNull` (`models/individual/Address.java:82-86`), `identifiers`,
`isSystemUser` (default false).

Two server-generated ids, which is easy to confuse:

- `id` — a server UUID (`service/EnrichmentService.java:69-70`).
- `individualId` — the human-readable **formatted individual ID from idgen**,
  idName `individual.id` (`EnrichmentService.java:63-71,178-182`;
  `HCS/individual/src/main/resources/application.properties:58`).

Both are system-generated. **Neither is ever asked for by voice** — this is
exactly the case `config/tenants/kb.json` marks `source: "system",
askByVoice: false`.

If `identifiers` is omitted, the server auto-creates one of type
`SYSTEM_GENERATED` holding `individual.id` (`EnrichmentService.java:234-247`).
So Dastak should omit it.

Create validators (`HCS/individual/.../service/IndividualService.java:101-109`):
`AddressTypeValidator` (two addresses of the same `type` → `INVALID_ADDRESS`),
`IExistentEntityValidator` (`DUPLICATE_ENTITY`), `IBoundaryValidator`
(`INDIVIDUAL_BOUNDARY_CODE_NOT_FOUND`; service failure fails the whole
request, `IBoundaryValidator.java:135-140`), `UniqueSubEntityValidator`,
`MobileNumberValidator` (pattern `\d+`,
`individual/src/main/resources/application.properties:89`),
`AadharNumberValidatorForCreate`, and `IdPoolValidatorForCreate` — the last
is a no-op unless `individual.beneficiary.id.validation.enabled=true`, and it
is `false` (`application.properties:67`).

### Ordering

**Individual → Household → HouseholdMember.** The member create resolves both
parents by `clientReferenceId`. With
`household.member.relationship.validation=false` (the default) a member will
still persist with `householdId`/`individualId` left unset if the parents have
not landed yet
(`HouseholdMemberEnrichmentService.java:91-99,127-134`) — which is a silent
data-quality failure, not an error. Dastak should create in order and wait for
each response rather than firing all three at once.

**Do not mix key styles within a bulk batch.** `CommonUtils.getIdMethod`
decides by looking at the *first* element whether the whole batch is resolved
by `id` or by `clientReferenceId` (`CommonUtils.java:406-425`). Similarly
`getTenantId` reads the tenant off an arbitrary element (:314-324), so one
batch must be one tenant.

---

## c. Project beneficiary and project task (the delivery record)

### Project beneficiary

| | |
|---|---|
| Create | `POST /project/beneficiary/v1/_create` (`HCS/project/.../web/controllers/ProjectApiController.java:121-122`), returns 202 |
| Bulk | `POST /project/beneficiary/v1/bulk/_create` (:111-112) — **async**, validated later in the Kafka consumer, so errors never reach the caller |
| Wrapper | `BeneficiaryRequest { RequestInfo, ProjectBeneficiary }` (`models/project/BeneficiaryRequest.java:26-34`) |

`ProjectBeneficiary` (`models/project/ProjectBeneficiary.java`): `projectId`
`@NotNull @Size(2,64)` (:30-33), `beneficiaryId` `@Size(2,64)` — **not**
`@NotNull` (:35-37), `beneficiaryClientReferenceId` (:45-47),
`dateOfRegistration` Long epoch-ms `@Min(0)` (:39-41), `tag` (:53-54).

`PbRequiredLinkValidator` requires `clientReferenceId` **and** at least one of
`beneficiaryId` / `beneficiaryClientReferenceId` → `REQUIRED_LINK_MISSING`
(`validator/beneficiary/PbRequiredLinkValidator.java:32,39-44`).

**What does `beneficiaryId` point at?** A household *or* an individual — and
the request does not say which. It is decided by the project type's
`beneficiaryType` (`HOUSEHOLD` | `INDIVIDUAL`,
`models/project/BeneficiaryType.java:9-11`), read from MDMS module
`HCM-PROJECT-TYPES`, master `projectTypes`
(`HCS/project/src/main/resources/application.properties:169`;
`HCS/project/.../Constants.java:7`), then switched on at
`validator/beneficiary/BeneficiaryValidator.java:131-140`. An unrecognised
type throws `INVALID_BENEFICIARY_TYPE` (:139).

**Dastak must read `beneficiaryType` from MDMS before it can file anything** —
whether a bed-net campaign registers the household or each individual as the
beneficiary changes the whole record shape. This is in the open questions.

`dateOfRegistration` is **not** auto-populated
(`service/enrichment/ProjectBeneficiaryEnrichmentService.java:45-62`), so
Dastak should send the visit time.

Also enforced: `tag` must be unique within the request
(`PbUniqueTagsValidator`) and across the DB
(`PbVoucherTagUniqueForCreateValidator.java:82`) → `DUPLICATE_ENTITY`.

### Project task — the delivery record

| | |
|---|---|
| Create | `POST /project/task/v1/_create` (`ProjectApiController.java:377-378`), returns 202 |
| Bulk | `POST /project/task/v1/bulk/_create` (:392-393) — async |
| Wrapper | `TaskRequest { RequestInfo, Task }` (`models/project/TaskRequest.java:27-35`) |

`Task` (`models/project/Task.java`): `projectId` `@NotNull` (:31-34),
`projectBeneficiaryId` (:36-38), `projectBeneficiaryClientReferenceId`
(:40-42), `resources` list (:44-47), `status` **`@NotNull`** (:75-77),
`address` (:67-69), and the date fields.

**There is no `plannedDeliveryDate` or `actualDeliveryDate`.** The timing
fields are `plannedStartDate`, `plannedEndDate`, `actualStartDate`,
`actualEndDate` (`Task.java:49-59`; DB columns at
`HCS/project/src/main/resources/db/migration/main/V20220103130700__task_create_ddl.sql:9-12`).
Dastak's "served on" is `actualStartDate`.

#### Status values — the full list

`status` is a **closed Java enum, not MDMS-driven**, despite what
`health-campaign-services/docs/health-api-specs/contracts/project.yml:1537-1540`
says. Defined in `models/project/TaskStatus.java`:

`ADMINISTRATION_FAILED` (:21), `ADMINISTRATION_SUCCESS` (:28),
`BENEFICIARY_REFUSED` (:35), `CLOSED_HOUSEHOLD` (:42), `DELIVERED` (:49),
`NOT_ADMINISTERED` (:56), `INELIGIBLE` (:66), `BENEFICIARY_DIED` (:73),
`BENEFICIARY_MIGRATED` (:80), `BENEFICIARY_ABSENT` (:87),
`BENEFICIARY_REFERRED` (:94), `VISITED` (:99), `VACCINATED_ELSEWHERE` (:108).

A trap: `@JsonCreator fromValue` does an exact string match and returns
**`null`** for anything unknown (:142-150). Combined with `@NotNull` on the
field, a typo'd status surfaces as "status must not be null" rather than
"invalid status". Dastak must only ever emit values from this list.

#### Product variant and quantity

Carried on `TaskResource` (`models/project/TaskResource.java`), a flat POJO:

| Field | Type | Required | Cite |
|---|---|---|---|
| `tenantId` | String | **yes** `@NotNull` | :32-34 |
| `productVariantId` | String | **yes** `@NotNull @Size(2,64)` | :44-47 |
| `quantity` | **Double** | **yes** `@NotNull` | :49-51 |
| `isDelivered` | Boolean | **yes** `@NotNull` | :53-55 |
| `deliveryComment` | String `@Size(0,1000)` | no | :57-59 |
| `clientReferenceId` | String | no | :36-38 |

`quantity` is a `Double` in Java, `int64` in the swagger and `bigint` in the DB
(`V20230103161300__task_resource_ddl.sql:7`). Dastak should send whole numbers.

#### The resources-vs-status rule — easy to get wrong

`PtIsResouceEmptyValidator` enforces **both directions**
(`validator/task/PtIsResouceEmptyValidator.java:48-70`), rejecting with
`TASK_NOT_ALLOWED`:

- `resources` empty while the status is **not** in the no-resource list → reject.
- `resources` non-empty while the status **is** in the no-resource list → reject.

The no-resource list is config `project.task.no.resource.validation.status`
(`HCS/project/src/main/resources/application.properties:190`):
`ADMINISTRATION_FAILED`, `BENEFICIARY_REFUSED`, `CLOSED_HOUSEHOLD`,
`NOT_ADMINISTERED`, `BENEFICIARY_DIED`, `BENEFICIARY_MIGRATED`,
`BENEFICIARY_ABSENT`, `VACCINATED_ELSEWHERE`.

**So `INELIGIBLE`, `BENEFICIARY_REFERRED` and `VISITED` must carry resources**,
while a refusal or a closed household must carry none. Dastak's
`DeliveryLine[]` → `resources` mapping has to switch on the outcome.

#### Reason, referral and administration-status fields

There are none. A repo-wide grep for `administrationStatus`,
`reasonIfReferred` and `reasonForDeletion` across
`*.java|*.yaml|*.yml|*.json|*.sql|*.md` in `health-campaign-services` returns
**zero hits**. What exists instead:

1. **`Task.status`** carries the reason at task level (the enum above).
2. **`TaskResource.isDelivered`** — per-product delivered flag.
3. **`TaskResource.deliveryComment`** — the free-text reason, ≤1000 chars.
   Note the DB column is still named `reasonIfNotDelivered`
   (`V20230103161300__task_resource_ddl.sql:9`) and the row mapper translates
   (`repository/rowmapper/TaskResourceRowMapper.java:30`). **API
   `deliveryComment` ⇄ DB `reasonIfNotDelivered`** — this matters for the
   duplicate-check SQL.
4. **`additionalFields`** — the escape hatch, on both `Task` and `TaskResource`.
   Shape: `{ schema, version, fields: [{ key, value }] }` where `key` and
   `value` are both `@NotNull` **Strings** (`models/core/AdditionalFields.java:29-39`,
   `models/core/Field.java:25-33`).

**This is where Dastak's `DeliveryLine.reason` and the worker's spoken reason
go**: `deliveryComment` per product line, and `additionalFields` on the task
for anything else worth keeping (scenario id, SOP gaps, confidence).

#### Must a ProjectBeneficiary exist before a Task?

Structurally yes; existence-wise it depends on a flag.

- **Always enforced:** `PtRequiredLinkValidator` needs `clientReferenceId` and
  one of the two beneficiary link ids → `REQUIRED_LINK_MISSING`
  (`validator/task/PtRequiredLinkValidator.java:32,39-45`). Its javadoc is
  explicit that the beneficiary is *allowed not to exist yet* (:20-26).
- **Flag-gated:** `PtProjectBeneficiaryIdValidator` looks the beneficiary up
  only when `project.relationship.validation` is true
  (`:68-78`), failing with `NON_EXISTENT_RELATED_ENTITY` (:84).

Default is `false` (`application.properties:194`) with the stated rationale
that records should not be rejected while a parent is still on the persister
queue (`config/ProjectConfiguration.java:236-238`). **Dastak should still
create the beneficiary first and use its returned id**, because the sandbox may
have the flag on and because an orphaned task is useless either way.

#### Task create validators

`HCS/project/.../service/ProjectTaskService.java:82-89`:
`PtRequiredLinkValidator` (link present), `PtExistentEntityValidator`
(duplicate `clientReferenceId` → `DUPLICATE_ENTITY`),
`PtIsResouceEmptyValidator` (the two-way rule above), `PtProjectIdValidator`
(gated), `PtProjectBeneficiaryIdValidator` (partly gated),
`PtProductVariantIdValidator` (gated — every `productVariantId` must exist in
the product service → `NON_EXISTENT_RELATED_ENTITY`,
`validator/task/PtProductVariantIdValidator.java:78-82`).

`PtResourceQuantityValidator` is **commented out of the chain** with
`FIXME add this back once requirement confirmation is done`
(`ProjectTaskService.java:81,91`). When live it would regex-match quantity
against MDMS master `taskQuantity` in module `HCM-TASK-QUANTITY-VALIDATION`.
Dastak's quantity rule must therefore enforce itself — HCM will not.

### Product variant — resolving `productVariantId` at runtime

`POST /product/variant/v1/_search`
(`HCS/product/.../web/controllers/ProductApiController.java:128-129`), with
**mandatory query params** `limit` (`@Min(0) @Max(1000)`), `offset` and
`tenantId` (:130-133).

Body: `ProductVariantSearchRequest { RequestInfo, ProductVariant }` where the
search model has `id: List<String>`, `productId: List<String>`, `sku`,
`variation` (`models/product/ProductVariantSearch.java:28-37`;
`models/core/EgovSearchModel.java:19-21`).

Response `ProductVariantResponse` — note the JSON key is singular
`"ProductVariant"` but the value is an **array**
(`models/product/ProductVariantResponse.java:37-43`).

`ProductVariant.id` is the value to put in `TaskResource.productVariantId`
(`models/product/ProductVariant.java`; `EgovModel.java:23-25`). This is exactly
how Dastak replaces the `PLACEHOLDER-PVAR-*` values in
`config/tenants/kb.json` at runtime.

---

## d. Closed, refused, ineligible and referred doors

### Where the values come from

They are a **closed Java enum**, `TaskStatus` (listed in section c), not MDMS.
A precise grep for `CLOSED_HOUSEHOLD|BENEFICIARY_REFUSED|NOT_ADMINISTERED|ADMINISTRATION_SUCCESS|ADMINISTRATION_FAILED`
across `DIGIT-Frontend/`, `DIGIT-Frontend-core/`, `DIGIT-UI-LIBRARIES/`,
`health-campaign-devops/`, `docs/` and `hackathon/` returns **zero hits** —
there is no MDMS master defining them in this snapshot.

Note there is **no `BENEFICIARY_INELIGIBLE`**. The canonical value is bare
`INELIGIBLE` (`models/project/TaskStatus.java:66`).

`CLOSED_HOUSEHOLD` also exists in a *second* enum, `UserActionEnum`
(`models/project/useraction/UserActionEnum.java:7-12`), but the reference app
does not use it for this — it records closed doors as Tasks.

The backend **does** validate the status: `fromValue` returns `null` for an
unknown string (`TaskStatus.java:143-150`), which then trips `@NotNull` on
`Task.status` under `@Valid` binding (`ProjectApiController.java:378`). A bad
status is a **400 before anything is queued**, reported as "status must not be
null" rather than "invalid status". The DB column itself has no constraint
(`V20220103130700__task_create_ddl.sql:14`, `varchar(1000)`).

### What the reference app actually writes

The Flutter app in this snapshot is the post-refactor, JSON-config-driven
build. The legacy `registration_delivery` / `closed_household` packages are
gone — there is no `DeliverInterventionBloc`, no `statusDelivered`, no
`reasonIfReferred` (all confirmed zero-hit). The Task payloads are a
compiled-in Dart map, `jsonConfig` in
`health-campaign-field-worker-app/packages/digit_flow_builder/lib/data/transformer_config.dart`
(abbreviated `tc` below), consumed by
`packages/digit_flow_builder/lib/action_handler/executors/transformer_executor.dart:38-43`.

| Scenario | Household | Individual | Member | ProjectBeneficiary | Task status | TaskResource |
|---|---|---|---|---|---|---|
| Successful delivery | existing | existing | existing | existing | `ADMINISTRATION_SUCCESS` (`tc:532`) | **yes**, qty + `deliveryComment` (`tc:589-608`) |
| Future/bulk doses | — | — | — | referenced | `DELIVERED` (`tc:435`) | **yes**, qty forced to 1 (`tc:506`) |
| Redose / revisit | — | — | — | referenced | `VISITED` (`tc:848`) | **yes**, comment `REDOSE` (`tc:918`) |
| Refusal (SMC) | no | no | no | referenced | `BENEFICIARY_REFUSED` (`tc:693`) | **none** |
| Absent / died / migrated | no | no | no | referenced | `BENEFICIARY_ABSENT` / `_DIED` / `_MIGRATED` | **none** |
| Refusal (Polio/LLIN) | no | no | no | referenced | `ADMINISTRATION_FAILED` (`tc:766`) | **none** |
| **Closed household** | **created** (`tc:1277`) | **created**, head only (`tc:1329`) | **created**, `isHead=true` (`tc:1443`) | **created** (`tc:1414`) | `CLOSED_HOUSEHOLD` (`tc:1463`) | **none** |
| Re-opened closed household | updated | — | — | — | `NOT_ADMINISTERED` via update (`registration_smc_flows.dart:7283`) | unchanged |
| Ineligible (SMC) | no | no | no | referenced | `INELIGIBLE` (`tc:623`) | **none** — but see the trap below |
| Referral | no | no | no | no | **no Task at all** | — |

### Does HCM still expect a household and a task for these doors?

**Yes — and this is the key design answer for Dastak's skip.**

A Task can never be an orphan. `PtRequiredLinkValidator` is **always on** and
rejects any Task missing both `projectBeneficiaryId` and
`projectBeneficiaryClientReferenceId` → `REQUIRED_LINK_MISSING`,
`NON_RECOVERABLE` (`validator/task/PtRequiredLinkValidator.java:41-44`,
registered at `service/ProjectTaskService.java:83`). Its javadoc says why: *"a
task saved without any beneficiary link is an orphan delivery that can never be
traced back to a person"* (:20-26).

So for a door where no beneficiary exists yet — exactly Dastak's skip case —
the reference app **mints the whole chain**: Household, head Individual,
HouseholdMember, ProjectBeneficiary, then the Task
(`tc:1273-1510`). That is the pattern Dastak must follow.

(An app-side quirk worth knowing: the closed-household flow JSON declares
`"entity": "HOUSEHOLD, INDIVIDUAL, MEMBER, PROJECTBENEFICIARY"` — omitting
TASK — yet the Task is written anyway, because `entity` is deliberately not
honoured as an include-filter. See the comment at
`packages/digit_flow_builder/lib/action_handler/executors/crud_executor.dart:59-68`.)

### The INELIGIBLE trap

`PtIsResouceEmptyValidator` enforces the resources↔status rule in **both**
directions (section c). The no-resource list
(`HCS/project/src/main/resources/application.properties:190`) is:

```
ADMINISTRATION_FAILED, BENEFICIARY_REFUSED, CLOSED_HOUSEHOLD, NOT_ADMINISTERED,
BENEFICIARY_DIED, BENEFICIARY_MIGRATED, BENEFICIARY_ABSENT, VACCINATED_ELSEWHERE
```

**`INELIGIBLE` is not in it.** But the reference app sends an ineligible task
with no resources (`tc:612-680`, no `resources` key). On upsync that should be
rejected as `TASK_NOT_ALLOWED` / `NON_RECOVERABLE`
(`PtIsResouceEmptyValidator.java:48-60`). This is a genuine app↔backend
contract mismatch, not a misreading — there is exactly one definition of the
property and no override anywhere in `health-campaign-devops/`.

**What Dastak does about it:** for `hcmOutcome: "ineligible"`, send the task
**with** resources, each carrying `isDelivered: false` and a
`deliveryComment` explaining the ineligibility. That satisfies the validator
under both readings — if the sandbox has `INELIGIBLE` in its list, we would be
rejected for sending resources, so this needs a live probe before we rely on
it. Logged as an open question.

### A second inconsistency: refusal is campaign-specific

The same field action — "they refused" — is stored as `BENEFICIARY_REFUSED` in
the SMC flows (`tc:693`) and as `ADMINISTRATION_FAILED` in the Polio/LLIN
flows (`tc:766`), with the real reason demoted to `additionalFields.reason`
(`tc:813`). Cross-campaign refusal reporting is not comparable without reading
`additionalFields`.

Dastak uses `BENEFICIARY_REFUSED` — it is the semantically correct value, it
is in the no-resource list, and the mapping lives in the tenant config so a
campaign that wants the Polio convention can change it without a code change.

### Referrals are not Tasks

The referral transformers (`tc:1511-1591`) emit **only** an `HFReferralModel`.
**`BENEFICIARY_REFERRED` is never written by the app** — it appears only as a
*search filter chip* that pivots the search to the `hFReferral` index
(`registration_smc_flows.dart:2290-2292`). See section g.

### SkipRecord → HCM mapping

How each `SkipRecord.reason` in `contracts/index.ts` is filed. All three mint
the full chain first, because a skipped door has no pre-existing beneficiary.

| `SkipRecord.reason` | `hcmOutcome` | Records written | Task status | `resources` |
|---|---|---|---|---|
| `closed` | `closed` | Household + head Individual + HouseholdMember + ProjectBeneficiary + Task | `CLOSED_HOUSEHOLD` | **empty** (in the no-resource list) |
| `refused` | `refused` | same chain + Task | `BENEFICIARY_REFUSED` | **empty** (in the no-resource list) |
| `ineligible` | `ineligible` | same chain + Task | `INELIGIBLE` | **present**, `isDelivered: false` + `deliveryComment` — see the trap above |

The head Individual for a skipped door is synthetic: the worker has not
learned a name, so `name.givenName` carries whatever was spoken, or a
placeholder. `spokenReason` goes into the task's `additionalFields` as a
`{ key, value }` pair, both Strings (`models/core/Field.java:25-33`).

The full-visit outcomes map the same way, except the household, individuals
and beneficiary are real rather than synthetic:

| `VisitResult.hcmOutcome` | Task status | `resources` |
|---|---|---|
| `delivered` | `ADMINISTRATION_SUCCESS` | one per `DeliveryLine`, `isDelivered: true` |
| `refused` | `BENEFICIARY_REFUSED` | empty |
| `referred` | — (an HFReferral, not a task; plus the delivery task if the rest of the household was served) | — |
| `closed` | `CLOSED_HOUSEHOLD` | empty |
| `ineligible` | `INELIGIBLE` | present, `isDelivered: false` |

This is why `SkipRecord` and `VisitResult` share the `HcmOutcome` type but are
separate shapes: a refusal heard partway through a real conversation is a
`VisitResult` against a real household, while a refusal at the threshold is a
`SkipRecord` that has to synthesise one.

---

## e. Address, boundary, lat-long and the Postgres schema

### Where the coordinates live

A household's coordinates are on its **address**, not on the household:
`Household.address.latitude` / `.longitude` / `.locationAccuracy`, all
`Double` (never `BigDecimal`), bounded `@DecimalMin(-90)/@DecimalMax(90)`,
±180, and `>= 0` respectively (`models/household/Address.java:48-60`).

**There is no `boundaryCode` field on `Household`.** `Household.java:28-43`
has only `memberCount`, `address`, `householdType`, `isDeleted`. The boundary
reaches the database as `address.locality.code` → column `address.localitycode`
(`HCS/household/src/main/resources/household-persister.yml:27,44`). Everything
else on the `Boundary` object — `geometry`, `id`, `tenantId`,
`additionalDetails` — is **dropped and never persisted**. Only `code` survives,
and it is `@NotNull` (`models/core/Boundary.java:30-32`).

The household address has **no `ward` field** (the class ends at `locality`,
`Address.java:93-96`); the *individual* address does
(`models/individual/Address.java:144-149`). This is why
`VisitHousehold.boundaryCode` in our contract is a single string.

Boundary hierarchy type for HCM is `HCM-Moz-Hierarchy`, configured identically
across six services (e.g. `HCS/household/src/main/resources/application.properties:105`,
`HCS/project/src/main/resources/application.properties:156`). The boundary
tables themselves are **not in this repo** — they live in the upstream core
`boundary-service`, reached over HTTP at
`/boundary-service/boundary/_search` and
`/boundary-service/boundary-relationships/_search`
(`HCS/transformer/src/main/resources/application.properties:113-115`).

### Postgres tables and columns

One database, one schema. The schema is a placeholder
(`SCHEMA_REPLACE_STRING`, e.g. `HouseholdRepository.java:76,84`) resolved per
tenant; with `is.environment.central.instance=false`
(`HCS/household/src/main/resources/application.properties:113-116`) it
resolves to **`public`**. The devops chart points every service at a single
database (`health-campaign-devops/deploy-as-code/helm/environments/health-dev.yaml:17`),
so cross-service joins are legal.

| Entity | Table | Key columns |
|---|---|---|
| Household | `household` | `id`, `tenantid`, `clientreferenceid`, `numberofmembers`, **`addressid`**, `householdtype`, `isdeleted` |
| Address | `address` | `id`, `tenantid`, **`latitude`**, **`longitude`**, `locationaccuracy`, **`localitycode`**, `doorno`, `landmark` |
| Household member | `household_member` | `id`, `householdid`, `householdclientreferenceid`, `individualid`, `isheadofhousehold` |
| Individual | `individual` | `id`, `clientreferenceid`, `givenname`, `familyname`, `dateofbirth`, `gender`, `individualid` |
| Individual address | `individual_address` | join table: `individualid`, `addressid`, `type` |
| Project beneficiary | `project_beneficiary` | `id`, `projectid`, **`beneficiaryid`**, **`beneficiaryclientreferenceid`**, `clientreferenceid`, `tag` |
| Project task | `project_task` | `id`, `clientreferenceid`, `projectid`, **`projectbeneficiaryid`**, `actualstartdate`, **`status`**, `addressid` |
| Task resource | **`task_resource`** | `id`, **`taskid`**, **`productvariantid`**, `quantity`, `isdelivered`, **`reasonifnotdelivered`** |

Sources: `HCS/household/src/main/resources/db/migration/main/V20221221165250__household_household_create_ddl.sql:1-17`
and `V20221221172150__household_address_ddl.sql:1-19`;
`V20230117172150__household_member_ddl.sql:1-17`;
`HCS/individual/.../V20221227123000__individual_individual_create_ddl.sql:1-28`;
`HCS/project/.../V20221226150912__project_beneficiary_ddl.sql:1-19`;
`V20220103130700__task_create_ddl.sql:1-24`;
`V20230103161300__task_resource_ddl.sql:1-16`.

Four traps worth writing down:

1. **The task resource table is `task_resource`, not `project_task_resource`.**
2. **`address` is one physical table shared by household, individual and
   project** — all three services run an identical
   `CREATE TABLE IF NOT EXISTS ADDRESS` and whichever deploys first wins
   (`household/.../V20221221172150__household_address_ddl.sql:1-19`,
   `individual/.../V20221227121300__individual_address_create_ddl.sql:1-19`,
   `project/.../V20220103131500__project_address_ddl.sql:1-19`).
3. **Household→address is one-to-one via `household.addressid`**, but
   **individual→address is many-to-many via the `individual_address` join
   table**. Different shapes.
4. **`address.locationaccuracy` is `int` in the DDL** (line 8) while the model
   is `Double` — the accuracy we send is rounded on write.

The household link to the beneficiary is polymorphic *and* dual-keyed:
`project_beneficiary.beneficiaryid = household.id` **or**
`beneficiaryclientreferenceid = household.clientreferenceid`, because an
offline-first client may only have the client reference
(`validator/beneficiary/BeneficiaryValidator.java:131-166`). Any query has to
handle both. `task_resource.taskid` is always the **server UUID**
`project_task.id`, never a client reference
(`repository/ProjectTaskRepository.java:118-137`).

### The 30-metre query

**PostGIS is not installed.** A repo-wide grep for
`postgis|earthdistance|cube|CREATE EXTENSION` across every `*.sql` under
`health-campaign-services/` returns zero hits, and there is **no index on
`address(latitude, longitude)`** — the only address indexes are
`idx_localityCode` and `uk_address_id`. So: a bounding-box prefilter, then
spherical law of cosines. The `6371.4` constant and the `LEAST(GREATEST(...))`
acos clamp below are taken from HCM's own implementation
(`HouseholdRepository.java:38-39`), scaled to metres.

```sql
-- Households with a delivery task within 30 m of a point.
-- Pure Postgres: no PostGIS, no cube/earthdistance.
-- Bind: :lat :lng :tenantId
WITH probe(lat, lng, radius_m) AS (
    VALUES (CAST(:lat AS double precision),
            CAST(:lng AS double precision),
            CAST(30.0 AS double precision))
),
box AS (  -- cheap window so acos() runs on a handful of rows, not the table
    SELECT lat, lng, radius_m,
           radius_m / 111320.0                                       AS d_lat,
           radius_m / (111320.0 * GREATEST(cos(radians(lat)), 1e-6)) AS d_lng
    FROM probe
),
nearby_household AS (
    SELECT * FROM (
        SELECT h.id                AS household_id,
               h.clientreferenceid AS household_client_reference_id,
               h.tenantid          AS tenant_id,
               h.numberofmembers   AS member_count,
               a.localitycode      AS boundary_code,
               a.latitude, a.longitude, a.locationaccuracy,
               b.radius_m,
               6371400.0 * acos(LEAST(GREATEST(
                     cos(radians(b.lat)) * cos(radians(a.latitude))
                       * cos(radians(a.longitude) - radians(b.lng))
                   + sin(radians(b.lat)) * sin(radians(a.latitude))
               , -1.0), 1.0)) AS distance_m
        FROM public.household h
        JOIN public.address   a ON a.id = h.addressid
                               AND a.tenantid = h.tenantid
        CROSS JOIN box b
        WHERE h.tenantid  = :tenantId
          AND h.isdeleted = false
          AND a.latitude  IS NOT NULL
          AND a.longitude IS NOT NULL
          AND a.latitude  BETWEEN b.lat - b.d_lat AND b.lat + b.d_lat
          AND a.longitude BETWEEN b.lng - b.d_lng AND b.lng + b.d_lng
    ) q
    WHERE q.distance_m <= q.radius_m
)
SELECT nh.household_id,
       nh.household_client_reference_id,
       nh.boundary_code,
       nh.member_count,
       round(nh.distance_m::numeric, 2) AS distance_metres,
       pt.id                            AS task_id,
       pt.status                        AS task_status,
       to_timestamp(COALESCE(pt.actualstartdate,
                             pt.clientcreatedtime,
                             pt.createdtime) / 1000.0) AS served_on,
       jsonb_agg(jsonb_build_object(
           'productVariantId',     tr.productvariantid,
           'sku',                  pv.sku,
           'productName',          p.name,
           'quantity',             tr.quantity,
           'isDelivered',          tr.isdelivered,
           'reasonIfNotDelivered', tr.reasonifnotdelivered
       ) ORDER BY tr.id) AS delivered
FROM nearby_household nh
JOIN public.project_beneficiary pb
       ON pb.tenantid  = nh.tenant_id
      AND pb.isdeleted = false
      AND (pb.beneficiaryid                = nh.household_id
        OR pb.beneficiaryclientreferenceid = nh.household_client_reference_id)
JOIN public.project_task pt
       ON pt.tenantid  = nh.tenant_id
      AND pt.isdeleted = false
      AND (pt.projectbeneficiaryid                = pb.id
        OR pt.projectbeneficiaryclientreferenceid = pb.clientreferenceid)
JOIN public.task_resource tr
       ON tr.taskid = pt.id          -- server UUID, never a client reference
      AND tr.isdeleted = false
LEFT JOIN public.product_variant pv ON pv.id = tr.productvariantid
LEFT JOIN public.product         p  ON p.id  = pv.productid
WHERE pt.status IN ('DELIVERED', 'ADMINISTRATION_SUCCESS', 'VISITED')
GROUP BY nh.household_id, nh.household_client_reference_id, nh.boundary_code,
         nh.member_count, nh.distance_m, pt.id, pt.status,
         pt.actualstartdate, pt.clientcreatedtime, pt.createdtime
ORDER BY nh.distance_m ASC, served_on DESC;
```

Note `reasonifnotdelivered` is the **DB name for the API's
`deliveryComment`** — see section c.

A caveat Dastak must handle honestly: 30 m is at or below the noise floor of a
phone GPS fix, and `address.locationaccuracy` is stored in metres. Comparing
`distance_m <= 30 + locationaccuracy` is the truthful version, and it is why
`DuplicateCheckResponse.status` is `possible_match` rather than a verdict.

There is also a ready-made materialized view, `household_address_mv`
(`HCS/referralmanagement/.../V20260426140000__household_address_mv_indexes_ddl.sql:1-47`),
which pre-joins `household` and `address` with `isdeleted = false`. It would
save the join at the cost of refresh staleness.

### Household `_search` DOES support radius — and the unit is kilometres

This matters: Dastak does **not** have to go to Postgres for the duplicate
check at all.

`HouseholdSearch` (`models/household/HouseholdSearch.java`) carries
`latitude` (:28-32), `longitude` (:34-38) and **`searchRadius`** (:46-49), all
`Double` and all annotated `@Exclude` so the generic query builder leaves them
out of the auto-generated WHERE and binds them by hand
(`models/core/Exclude.java:12`; enforced at `GenericQueryBuilder.java:135`).

Proximity mode engages only when **all three** are non-null
(`HCS/household/.../service/HouseholdService.java:258-260`, dispatched at
:147-151).

**The radius is in KILOMETRES.** The distance formula uses `6371.4` — the
Earth's radius in km (`HouseholdRepository.java:38-39`) — and the javadoc says
so outright (`HouseholdSearch.java:43-45`). So **30 metres is
`"searchRadius": 0.03`**. Getting this wrong by a factor of 1000 is the
easiest possible mistake here.

```
POST /household/v1/_search?tenantId=kb&limit=100&offset=0&includeDeleted=false
```
```json
{
  "RequestInfo": { "...": "standard envelope" },
  "Household": {
    "latitude": -13.234567,
    "longitude": 34.567890,
    "searchRadius": 0.03
  }
}
```

Results come back ordered by distance ascending
(`HouseholdRepository.java:186`). Three caveats:

- The comparison is strict `<` (:180), so a household at exactly 30 m is excluded.
- If **only** `id` or **only** `clientReferenceId` is supplied,
  `isSearchByIdOnly` short-circuits and **the radius is silently ignored**
  (`HouseholdService.java:125-144`).
- `lastChangedSince` is accepted but **not applied** in `findByRadius` —
  compare :127-129 with :176-180.

Also note the JSON key is `boundaryCode` while the Java field is
`localityCode` (`HouseholdSearch.java:25-26`) — deliberate, because the query
builder reflects on the field name to match the `address.localitycode` column.

`IndividualSearch` has the same radius feature
(`models/individual/IndividualSearch.java:115-117`).

**Design consequence for Dastak:** the duplicate check should prefer
`household/v1/_search` with `searchRadius: 0.03` over the raw SQL, because
HCM search reads the live database that `HCM_URL` writes to, whereas
`DATABASE_URL` may be a static snapshot (see the open questions). The SQL
above stays useful for enrichment — it is the only way to get the *delivered
products* for a matched household in one round trip.

---

## f. Project and campaign configuration

### The headline: delivery rules come free with the project

**Dastak does not need an MDMS call to get the campaign's delivery rules.** The
entire project type — cycles, deliveries, dose criteria, eligibility
conditions, product variants and quantities — is embedded verbatim inside the
project record at **`Project.additionalDetails.projectType`**, written there by
project-factory when the campaign is created
(`HCS/project-factory/src/server/utils/transforms/projectTypeUtils.ts:50-78`,
where `additionalDetails.projectType` is set to the whole MDMS projectType
object).

So **one `/project/v1/_search` call gets the project and its full delivery
configuration**. MDMS is needed only for app-level config: forms, mandatory
fields, enum lists and the service registry.

(Caveat at `projectTypeUtils.ts:42-47`: if the campaign had no delivery rules,
a hardcoded Mozambique `LLIN-mz` record is substituted. Do not rely on that
path.)

### How a field worker finds their project

Two calls, keyed off the logged-in user's uuid
(`health-campaign-field-worker-app/apps/health_campaign_field_worker_app/lib/blocs/project/project.dart:218-280`):

1. `POST /project/staff/v1/_search` with `ProjectStaff.staffId = [user.uuid]`
   (:226-227)
2. `POST /project/v1/_search` with `id = projectStaff.projectId` (:264-266)

Note the asymmetry: the **search** key is `staffId`, but the entity field is
`userId` (`models/project/ProjectStaff.java:27-51`).

Project search takes `limit`, `offset` and `tenantId` as **required query
params**, and the v1 body key is `"Projects"` — an *array* — not `"Project"`
(`ProjectApiController.java:487-501`; `models/project/ProjectRequest.java:35-39`).
The v2 search at `/project/v2/_search` takes a singular `"Project"` object
with a flat `boundaryCode` field; v1 filters boundary as
`Projects[0].address.boundary` (`ProjectAddressQueryBuilder.java:137`).

One inconsistency to handle: the JSON key is **`referenceID`** (capital ID) on
`Project.java:56` but **`referenceId`** on `ProjectSearch.java:85`.

### Product variants

Two calls, not one
(`project.dart:758-784`): `POST /project/resource/v1/_search` with
`{projectId: [...]}` gives `ProjectResource.resource.productVariantId`
(`models/project/ProjectProductVariant.java:23-33`), then
`POST /product/variant/v1/_search` with `{id: [...]}` resolves `sku` and
`variation` for display.

**But the second call is often unnecessary** — the variants a beneficiary is
eligible for, *with quantities*, are already in the project payload at
`additionalDetails.projectType.cycles[].deliveries[].doseCriteria[].ProductVariants[]`,
each `{ productVariantId, quantity }`
(`packages/digit_data_model/lib/models/project_type/project_type_model.dart:71-91`).
Note the JSON key is **`ProductVariants`** with capital P and V.

### Delivery rules and eligibility

```
projectType
 └─ cycles[]           { id, startDate, endDate, mandatoryWaitSinceLastCycleInDays }
     └─ deliveries[]   { id, deliveryStrategy: DIRECT|INDIRECT,
                         deliveryMethod: HOUSEHOLDSTRATEGY|TRANSITPOST|CLF|OUTSIDEHOUSEHOLD }
         └─ doseCriteria[]        { condition: "<expr>", ProductVariants[] }
             └─ ProductVariants[] { productVariantId, quantity }
```

A real `projectTypes` record is checked in at
`HCS/project/src/test/resources/responses/mdms-household-response.json`, and
it is worth reading because it describes exactly our scenario:

```json
{
  "code": "LLIN-Default",
  "group": "MALARIA",
  "beneficiaryType": "HOUSEHOLD",
  "eligibilityCriteria": ["All households are eligible.", "Prison inmates are eligible."],
  "taskProcedure": [
    "1 bednet is to be distributed per 2 household members.",
    "If there are 4 household members, 2 bednets should be distributed.",
    "If there are 5 household members, 3 bednets should be distributed."
  ],
  "resources": [
    { "productVariantId": "943dd353-...", "isBaseUnitVariant": false },
    { "productVariantId": "07bf993a-...", "isBaseUnitVariant": true }
  ]
}
```

**That `taskProcedure` is our `quantityRule` in prose**, which is a good sign
the "1 net per 2 members, round up" rule in `config/tenants/kb.json` matches
the campaign shape. `beneficiaryType: "HOUSEHOLD"` here is the value that
decides what `ProjectBeneficiary.beneficiaryId` points at (section c) — the
sibling file `mdms-individual-response.json` is identical but `INDIVIDUAL`.

#### Condition expressions

Conditions are strings like `0<=ageandage<=59`. **The `and` has no spaces** —
that is not a typo, it is how the console serialises them
(`DIGIT-Frontend/health/micro-ui-react19/web/packages/modules/campaign-manager/src/utils/transformUpdateCreateData.js:9-27`).
Real examples at
`HCS/project-factory/src/server/__tests__/generateUtils.outsideHousehold.test.ts:243,288`.

**`age` is in MONTHS, derived from `dateOfBirth`** — declared in the flow
config as `"transformations": { "age": { "type": "ageInMonths", "source": "dateOfBirth" } }`
(`health-campaign-field-worker-app/apps/health_campaign_field_worker_app/lib/sampleJsonConfigs/mdms_jsons_files/polio_household_strategy.json:567-638`),
and confirmed by the polio `0<=ageandage<=59` rule meaning 0–59 months. Getting
this wrong turns a 5-year-old into a 5-month-old.

A non-boolean form also exists for quantity, e.g.
`MIN(CEIL(memberCount/2), 3)` (`transformUpdateCreateData.js:74`) — when the
expression evaluates to a number rather than a boolean, that number becomes
the `quantity` on each product variant
(`packages/digit_flow_builder/lib/blocs/wrapper/computed_list_evaluator.dart:300-306`).

The evaluator sanitises before parsing — `' and ' → ' && '`, then expands
chained comparisons like `60<=age<=180` into `60<=age&&age<=180`
(`computed_list_evaluator.dart:325-340`), and evaluates with `FormulaParser`
(`packages/digit_formula_parser/lib/src/formula_parser_base.dart:17-57`). The
HCM-specific entry point is
`apps/health_campaign_field_worker_app/lib/utils/eligibility_navigation_executor.dart:94-146`,
where a `doseCriteria` with **no condition is eligible by default** (:143).

Current cycle is the one whose `startDate < now < endDate`
(`project.dart:1207-1216`).

### Configurable mandatory fields

This is the answer to "which fields are mandatory, per tenant": **MDMS
`HCM-ADMIN-CONSOLE.FormConfig`, filtered by the campaign**
(`project.dart:1130-1137`):

```
schemaCode: "HCM-ADMIN-CONSOLE.FormConfig"
filters:    { "project": <Project.referenceID> }
```

Each field carries `mandatory: true|false` plus a `validations[]` array
(`required`, `minLength`, `maxLength`, `pattern`), `fieldName`, `format`,
`hidden`, `readOnly` and either `enums` or a `schemaCode` pointing at the MDMS
master supplying its options
(`DIGIT-Frontend/health/micro-ui-react19/web/packages/modules/campaign-manager/src/pages/employee/NewAppConfiguration/transformers/mdmsToAppConfig.js:369-404`).
A real one is checked in at
`health-campaign-field-worker-app/apps/health_campaign_field_worker_app/lib/sampleJsonConfigs/closed_household.dart:1-120`.

**A mandatory field cannot be switched off in the console**
(`.../NewAppConfiguration/PanelFieldDisplay.js:14`), which makes this a
genuine source of truth rather than a default.

A naming inconsistency to handle: field-level config uses `mandatory` plus
`validations[].type == "required"`, while the widgets read a `required`
boolean (`packages/digit_flow_builder/lib/widgets/implementations/text_input_widget.dart:27`).

There is **no** `HCM-FIELD-APP-CONFIG`, no `requiredFields` key and no
`isRequired` key — those names do not exist. (`ROW_VERSIONS` does exist, but
under module `module-version`, and it is a cache-invalidation stamp.)

Coarser, per-tenant app behaviour lives in `HCM.APP_CONFIG`
(`apps/.../lib/models/app_config/app_config_model.dart:176-191`), which
notably includes **`PROXIMITY_SEARCH_RANGE`** — the tenant's own duplicate
radius. Dastak should prefer that over its hardcoded `duplicateRadiusM: 30`
when it is present.

### MDMS: which service and which shape

Two independent axes, and the defaults disagree across components:

- **Context path**: `egov-mdms-service` vs `mdms-v2`
- **Request shape**: v1 (`moduleDetails`/`masterDetails`) vs v2 (`schemaCode`/`filters`)

Only the `egov-mdms-service` chart is actually deployed
(`health-campaign-devops/deploy-as-code/helm/environments/health-dev.yaml:290-301`);
there is **no `mdms-v2` block in any environment file**.

**Dastak should use `egov-mdms-service/v2/_search`** — exactly what the
production Flutter app uses
(`apps/.../lib/utils/environment_config.dart:103-105`).

```json
POST {HCM_URL}/egov-mdms-service/v2/_search
{
  "RequestInfo": { "...": "standard envelope" },
  "MdmsCriteria": {
    "tenantId": "kb",
    "schemaCode": "HCM-PROJECT-TYPES.projectTypes",
    "filters": { "code": "<projectType>" },
    "limit": 5000,
    "isActive": true
  }
}
```

Response is `{ "mdms": [ { id, tenantId, schemaCode, uniqueIdentifier, data, isActive } ] }`
— the payload is in `data`
(`apps/.../lib/data/repositories/remote/mdms.dart:30-58`;
contract at `HCS/project-factory/src/server/models/MDMS.d.ts:28-62`).

The seven modules a field client reads
(`apps/.../lib/models/entities/mdms_module_enums.dart:7-22`):
`common-masters`, `HCM`, `HCM-SERVICE-REGISTRY`, `module-version`,
`RAINMAKER-PGR`, `HCM-ADMIN-CONSOLE`, `HCM-PROJECT-TYPES`.

### The service registry — no hardcoded paths

The reference app hardcodes **no** API paths. They all come from MDMS
`HCM-SERVICE-REGISTRY.serviceRegistry`, whose records are
`{ service, actions: [{ entityName, path, action }] }`, assembled into a
per-entity action map
(`apps/.../lib/blocs/app_initialization/app_initialization.dart:170-189`;
`packages/digit_data_model/lib/data/data_repository.dart:49-61`). The single
exception is the boundary relationship path, hardcoded at
`apps/.../lib/data/repositories/remote/mdms.dart:104-107`.

Dastak should read the registry too rather than hardcoding the paths in
section b — but should keep the paths as a fallback, since no actual registry
record exists in this repo to verify the shape against.

### Boundary hierarchy

`hierarchyType` comes from the **project**, not from configuration:
`Project.additionalDetails.hierarchyType`
(`apps/.../lib/utils/runtime_hierarchy.dart:17-33`, which returns it verbatim
and falls back to the env default `ADMIN`). Values seen in the repo include
`ADMIN`, `Health`, `TEST_7500` and `CONSOLEHCM` — so the `HCM-Moz-Hierarchy`
default in the service properties (section e) is *not* necessarily what a
given project uses.

The worker's scope is the project's own `address.boundaryType` and
`address.boundary` (`project.dart:1243-1285`). The tree is fetched from
`/boundary-service/boundary-relationships/_search` with **query params and an
empty body** — `tenantId`, `codes`, `includeChildren=true`, `hierarchyType`
(`packages/digit_data_model/lib/data/repositories/remote/boundary.dart:28-39`;
server-side equivalent at
`HCS/facility/src/main/java/org/egov/facility/service/BoundaryDescendantService.java:112-121`).
Response key is `TenantBoundary`, with `[0].boundary` holding the nested tree.

To discover which hierarchies exist for a tenant:
`POST /boundary-service/boundary-hierarchy-definition/_search` with
`{"BoundaryTypeHierarchySearchCriteria": {"tenantId": "kb", "limit": N, "offset": M}}`,
returning `{"BoundaryHierarchy": [{"hierarchyType": "..."}]}`
(`BoundaryDescendantService.java:137-171`).

### What Dastak reads at runtime vs keeps in config

| Thing | Source | In `kb.json`? |
|---|---|---|
| Base URL, tenant | env (`HCM_URL`, `TENANT`) | no |
| API paths | `HCM-SERVICE-REGISTRY.serviceRegistry` | fallback only |
| Which project is mine | project staff search → project search | no |
| `projectId` | the resolved project | **placeholder, overlaid** |
| Cycles, deliveries, dose criteria, conditions | `Project.additionalDetails.projectType` | no — free with the project |
| `beneficiaryType` (household vs individual) | same | no |
| Product variant ids and quantities | same, plus product variant search for names | **placeholders, overlaid** |
| Mandatory fields and validations | `HCM-ADMIN-CONSOLE.FormConfig` filtered by project | **seed, overlaid** |
| Duplicate radius | `HCM.APP_CONFIG.PROXIMITY_SEARCH_RANGE` | **seed (30 m), overlaid** |
| Boundary hierarchy and scope | `Project.additionalDetails.hierarchyType` + `address.boundary` | no |
| SOP scenarios | **nothing in HCM models these** | **yes — this is genuinely ours** |

That last row is the important one. HCM has `eligibilityCriteria` and
`taskProcedure` as **free-text string arrays** meant for humans to read, not
structured SOP steps a machine can check against. Nothing in HCM expresses
"the worker must say how to wash the net". **That is the gap Dastak fills**,
and it is why `sopScenarios` lives in our config rather than being read from
HCM — while everything else that HCM does model is read from HCM.

---

## g. Referrals

The `referralmanagement` service (context path `/referralmanagement`,
`HCS/referralmanagement/src/main/resources/application.properties:1`) exposes
**three independent referral-ish resources**, and choosing the wrong one is
the main risk here.

| Resource | Create endpoint | Body key | What it means |
|---|---|---|---|
| `HFReferral` | `POST /referralmanagement/hf-referral/v1/_create` (`RM/web/controllers/HFReferralApiController.java:69-70`) | `"HFReferral"` | Refer this person to a **health facility**. **This is the one the app writes.** |
| `Referral` | `POST /referralmanagement/v1/_create` (`RM/web/controllers/ReferralManagementApiController.java:62-63`) | `"Referral"` | Richer: refer to a **staff member or facility**, with `reasons[]` and an optional `sideEffect` link |
| `SideEffect` | `POST /referralmanagement/side-effect/v1/_create` (`RM/web/controllers/SideEffectApiController.java:53-54`) | `"SideEffect"` | An adverse event, anchored to a delivery **Task** |

(`RM` abbreviates
`HCS/referralmanagement/src/main/java/org/egov/referralmanagement`.)

### Dastak uses HFReferral

Three reasons: it is the only one the reference app actually creates, it is
the simplest to satisfy, and it is the one that means "send this person to a
clinic" — which is what the `health_referral` scenario is.

`HFReferral` (`models/referralmanagement/hfreferral/HFReferral.java`):

| Field | Required | Cite |
|---|---|---|
| `tenantId` | **yes** `@NotNull` | `EgovModel.java:27-30` |
| **`symptom`** | **yes** `@NotNull @Size(2,256)` — a **singular String**, not a list | `HFReferral.java:31-34` |
| `projectId` | no, but validated if present | `HFReferral.java:23-25` |
| `projectFacilityId` | no, but validated if present | `HFReferral.java:27-29` |
| `beneficiaryId` | no, `@Size(max=100)`, **unvalidated free text** | `HFReferral.java:40-42` |
| `referralCode` | no | `HFReferral.java:44-46` |
| `symptomSurveyId`, `nationalLevelId` | no | `HFReferral.java:36-50` |

**The strictly minimal valid body is `tenantId` + `symptom`.** Unlike
`Referral`, there is no `HfrRequiredLinkValidator`, so `clientReferenceId` is
not structurally required (`HfrExistentEntityValidator.java:77` skips blank
ones). Dastak sends it anyway — without it there is no idempotency on retry.

One thing to watch: `projectId` and `projectFacilityId` existence checks are
**always live** for HFReferral (`RM/service/HFReferralService.java:64-67`) —
they are *not* gated behind `referralmanagement.relationship.validation` the
way the `Referral` chain is. So sending a wrong facility id is a hard
rejection, while omitting it is fine.

```json
POST /referralmanagement/hf-referral/v1/_create
{
  "RequestInfo": { "...": "standard envelope" },
  "HFReferral": {
    "tenantId": "kb",
    "clientReferenceId": "<derived from visitId>",
    "symptom": "FEVER",
    "beneficiaryId": "<individual id or client reference>",
    "rowVersion": 1
  }
}
```

### Referral reason / symptom values

**The backend enforces nothing.** `HFReferral.symptom` is a free String
(2–256 chars) and `Referral.reasons` is an unvalidated `List<String>`. There
is no enum and no MDMS lookup in the service.

The vocabulary is app/MDMS convention, fetched at runtime from MDMS schema
**`HCM.REFERRAL_REASONS`**
(`health-campaign-field-worker-app/apps/health_campaign_field_worker_app/lib/models/entities/mdms_master_enums.dart:12-13`;
requested at `.../lib/data/repositories/remote/mdms.dart:130`). The master
data itself is **not in this repo**, but the app's hardcoded fallback gives
the four canonical codes
(`.../lib/sampleJsonConfigs/hf_referral.dart:1413-1459`):

- `FEVER`
- `SICK`
- `DRUG_SE_CC` — drug side effect, current cycle
- `DRUG_SE_PC` — drug side effect, previous cycle

These are hardcoded a second time in Dart, mapping each to a follow-up
checklist page (`packages/digit_flow_builder/lib/utils/function_registry.dart:2149-2155`),
which means an MDMS reason outside these four renders a radio option that
leads nowhere. Dastak should read the master at runtime but fall back to these
four.

The chosen value lands on **`HFReferral.symptom`** — note the rename from
`referralReason` (`packages/digit_flow_builder/lib/data/transformer_config.dart:1566-1567`).

### Referring does NOT create a Task

This is the finding that matters most for `hcmOutcome: "referred"`.

`TaskStatus.BENEFICIARY_REFERRED` exists in the Java enum
(`models/project/TaskStatus.java:94`) — but a grep for it across the whole of
`health-campaign-services` returns **exactly one hit: the enum declaration
itself**. Nothing reads or writes it. There is no foreign key from either
referral table to `project_task`.

On the app side the referral `CREATE_EVENT` emits **only** an
`HFReferralModel` (`transformer_config.dart:1553-1591`, whose `models` block
contains nothing else), and the app's own `TaskStatus` constants class has no
`beneficiaryReferred` member at all (`function_registry.dart:143-155`).

What "BENEFICIARY_REFERRED" actually is in the app is a **derived UI state**:
a tag rendered when `hasReferralForCurrentCycle(item.hFReferral)` is true
(`registration_smc_flows.dart:1107-1113`), and a search filter that pivots to
the **HFReferral index** rather than filtering on `Task.status`
(`registration_smc_flows.dart:2270-2292`).

**So for `hcmOutcome: "referred"` Dastak writes an HFReferral, and — if the
rest of the household was still served — a normal delivery Task alongside it.
It does not write a task with status `BENEFICIARY_REFERRED`.** The
`health_referral` draft scenario in `config/tenants/kb.json` says exactly
this: complete the delivery for the rest of the household *and* record the
referral.

### If we ever need the richer `Referral`

Two traps, both worth writing down now:

- **`recipientType` is a plain String with no `@NotNull`, but a null value
  NPEs.** `RmRecipientIdValidator` switches on it directly
  (`RM/validator/RmRecipientIdValidator.java:72-86`), so null gives an opaque
  500 rather than a validation error. The only accepted values are `STAFF`
  and `FACILITY` (`RM/Constants.java:16-17`); `HOUSEHOLD` is declared at
  `Constants.java:18` but rejected by the switch.
- **`reasons` is `@NotNull @Size(min=1)`** (`Referral.java:48-51`), and
  `clientReferenceId` plus one of the two beneficiary links is required by
  `RmRequiredLinkValidator` (`RM/validator/RmRequiredLinkValidator.java:34-59`).

A `SideEffect` is always anchored to a Task — `taskClientReferenceId` is
`@NotNull` (`SideEffect.java:28-31`) and the DDL column is `NOT NULL`. Dastak
has no adverse-event flow, so this is noted only to explain why
`Referral.sideEffect` exists.

Finally: **`HFReferral` is absent from the OpenAPI contract entirely** —
`health-campaign-services/docs/health-api-specs/contracts/referral-management.yml`
has no `hf-referral` path and no `HFReferral` schema. The Java annotations are
the only contract.

---

## Open questions

Ordered by how much they would cost us to get wrong.

### 1. Does `DATABASE_URL` reflect records written through `HCM_URL` during the event, or is it a static snapshot?

**This decides where the duplicate check reads from, and it is the single
most important unknown.** The organisers describe `DATABASE_URL` as
"read-only Postgres, synthetic data", which is compatible with both readings.

- If it is **live**, the SQL in section e is the best option: one round trip
  gives the matched household *and* what was delivered to it.
- If it is a **static snapshot**, then any door served earlier the same day —
  by us or by another team — is invisible to it, and the duplicate check is
  worse than useless: it would confidently say "clear" at a door we served an
  hour ago.

**Mitigation already chosen:** prefer `POST /household/v1/_search` with
`searchRadius: 0.03`, which reads whatever database `HCM_URL` writes to and
is therefore correct under both readings. Use the SQL only to enrich a match
that search has already found. This needs one probe to confirm: write a
household through `HCM_URL`, then query `DATABASE_URL` for it.

### 2. Is tenant `kb` actually provisioned, and with what?

**The string `kb` does not appear anywhere in this repo.** The committed
environments use `mz`
(`health-campaign-devops/deploy-as-code/helm/environments/health-demo.yaml:211`)
and `default`. An unprovisioned tenant surfaces as `InvalidTenantIdException`
→ `TENANT_ID_INVALID`. Unknown until we can call the sandbox.

Downstream of this: which project exists for `kb`, which product variants,
which boundary codes, and which hierarchy (the services default to
`HCM-Moz-Hierarchy`).

### 3. Is the project's `beneficiaryType` `HOUSEHOLD` or `INDIVIDUAL`?

`ProjectBeneficiary.beneficiaryId` is polymorphic and the request does not say
which it is — it is resolved from the project type's `beneficiaryType`
(`BeneficiaryValidator.java:131-140`). A campaign that registers households
and one that registers individuals produce **completely different record
shapes** from the same conversation.

The *retrieval path* is settled (section f): it arrives with the project, at
`Project.additionalDetails.projectType.beneficiaryType`, with an MDMS lookup
by `projectTypeId` as the fallback. What is unknown is the **value for `kb`**,
and that cannot be known until we can call the sandbox. A bed-net campaign is
usually `HOUSEHOLD` — the checked-in `LLIN-Default` record is
(`HCS/project/src/test/resources/responses/mdms-household-response.json`) —
but Dastak must read it, not assume it.

### 3b. Is `Project.additionalDetails` populated at all?

Section f's main finding — that delivery rules ship inside the project — holds
only for projects created through project-factory
(`projectTypeUtils.ts:50-78`). `additionalDetails` is an untyped `Object`
server-side and nothing validates it, so a project created by a direct API
call would have it empty, and we would have to fall back to an MDMS
`HCM-PROJECT-TYPES.projectTypes` lookup by `projectTypeId`. **Dastak must
implement both paths**, as the reference app does
(`project.dart:1197-1206`).

### 4. Which validation flags are on in the sandbox?

Two flags change what is accepted, and both default to `false` in the repo:

- `project.relationship.validation`
  (`HCS/project/src/main/resources/application.properties:194`) — when off,
  tasks and beneficiaries are accepted whose parents do not exist, and
  `productVariantId` is not checked.
- `household.member.relationship.validation`
  (`HouseholdMemberConfiguration.java:46-47`) — when off, a member persists
  with `householdId` and `individualId` **left unset** if the parents have not
  landed yet. That is a silent data-quality failure, not an error.

Dastak sends payloads valid under the strict reading either way, but we
cannot verify the second failure mode without knowing the flag.

### 5. Does the sandbox's no-resource status list include `INELIGIBLE`?

In-repo it does not
(`HCS/project/src/main/resources/application.properties:190`), which means
the reference app's own ineligible tasks should be rejected on upsync. There
is exactly one definition of this property and no override in
`health-campaign-devops/`. Our `hcmOutcomes.ineligible` sends resources,
which is correct under the in-repo reading and **wrong** if the sandbox has
patched the list. One probe settles it.

### 6. Does the gateway overwrite `RequestInfo.userInfo` from the token?

The zuul source is not in the repo — only its Helm chart. If the gateway
enriches `userInfo` from the auth token, we can send it as null; if it only
validates `authToken` and passes the body through, omitting `userInfo.uuid`
causes an **NPE in household, individual and project** (they do not null-guard,
unlike `worker-registry` and `referralmanagement`). Dastak always sends a full
`userInfo`, which is safe under both readings, but this determines whether a
500 we see is our fault.

### 7. Which roles can create households, individuals and tasks?

No `ACCESSCONTROL-ROLEACTIONS` MDMS data is in the repo, so the role→action
mapping enforced at the gateway is unknown. The only role check in service
code is `COMMUNITY_CREATOR` for `COMMUNITY` households
(`HCommunityValidator.java:43-56`). We will find out at first call.

### 8. Smaller unknowns

- **Is `/egov-mdms-service/v2/_search` reachable?** It is **not** in the zuul
  open-endpoint whitelist (`health-dev.yaml:427` lists only the `v1` paths),
  so it is presumably reachable authenticated — but that is inferred, not
  verified. Also, no MDMS service source is in this repo at all, so which
  binary serves `v2` is inferred from the deployed image tag.
- **No `HCM-SERVICE-REGISTRY.serviceRegistry` record is checked in**, so the
  action-map shape is inferred from the parsing code. Dastak keeps the
  hardcoded paths from section b as a fallback for exactly this reason.
- **No `HCM-ADMIN-CONSOLE.FormConfig` record is checked in either**, and the
  one sample is filtered by `"project": "LLIN-mz"` (a type code) while the
  runtime filter uses `Project.referenceID` (a campaign number like
  `CMP-2024-07-30-001374`). The clone utility uses the campaign number
  (`appConfigCloneUtils.ts:108,126`), which suggests the sample is stale.
- **`HCM.HOUSEHOLD_MEMBER_RELATIONSHIP_TYPES`** — the allowed
  `relationshipType` codes are fetched from MDMS at runtime and are not in
  the repo. Missing master = the **whole request fails**
  (`HmRelationshipTypeValidator.java:84-86`). Dastak omits
  `memberRelationships` entirely until these are known.
- **`HCM.REFERRAL_REASONS`** — the real list is runtime MDMS. The four
  fallback codes are from the app's hardcoded enum, not a master file.
- **Token refresh.** No client in the repo issues a `refresh_token` grant, so
  that request shape is unverified. Access tokens last 7 days in the
  committed env, so this may never matter during the event.
- **`address.locationaccuracy` is `int` in the DDL** but `Double` in the
  model, so the accuracy we send is rounded on write.
- **Which boundary hierarchy level `localitycode` should hold.** By
  convention the lowest (village), but no validator enforces a level.
- **Three persister defects found in `referral-management-persister.yml`**
  (`referralCode` never written, swapped bind order on the referral UPDATE,
  `localityCode` dropped for HFReferral). The deployed persister is loaded
  from an external config repo not in this snapshot, so these may not be live.
  They only affect referral read-back, not our writes.
