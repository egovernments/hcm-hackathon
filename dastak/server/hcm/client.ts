/**
 * The HCM client interface.
 *
 * This is the whole surface the rest of Dastak is allowed to see. `brain/`,
 * `duplicate/` and the routes in `server/index.ts` depend on this file and
 * never build an HCM payload themselves — the wire shapes, the RequestInfo
 * envelope and the `clientReferenceId` rules all stay inside `server/hcm/`.
 *
 * Two implementations satisfy it:
 *
 * - `fixture.ts` — fixed data, no network. Lets the phone app, the brain and
 *   the duplicate check be built and demonstrated before (or without) the
 *   sandbox.
 * - `live.ts` — the real sandbox at `HCM_URL`.
 *
 * `index.ts` picks between them. The inputs below are Dastak-shaped, not
 * HCM-shaped: no `rowVersion`, no `auditDetails`, no `tenantId` on every
 * nested object. The live client adds all of that.
 *
 * Field-by-field mapping and the citations behind it: specs/SUMMARY.md
 * sections a–g.
 */

import type { DeliveryLine, SkipRecord, VisitCapture, VisitResult } from '../../contracts';

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

/**
 * One role from the login response. HCM wants `id` as well as `code`, and the
 * individual service's ABAC path reads the whole object back out.
 */
export interface HcmRole {
  id?: number;
  name?: string;
  code?: string;
  tenantId?: string;
}

/**
 * `RequestInfo.userInfo`, which HCM dereferences without a null guard in
 * household, individual and project — so it is mandatory in practice even
 * though nothing annotates it (specs/SUMMARY.md section a).
 *
 * Populated verbatim from the login response's `UserRequest`, plus
 * `type: "EMPLOYEE"`, which `UserRequest` does not return but the individual
 * service reads.
 */
export interface HcmUserInfo {
  id?: number;
  uuid: string;
  userName?: string;
  name?: string;
  type: string;
  tenantId: string;
  roles: HcmRole[];
  mobileNumber?: string | null;
  emailId?: string | null;
}

export interface HcmToken {
  accessToken: string;
  /** Kept because every subsequent write needs `userInfo.uuid`. */
  userInfo: HcmUserInfo;
  /** Epoch ms. The live client re-mints shortly before this. */
  expiresAt: number;
}

// ---------------------------------------------------------------------------
// Registry writes
// ---------------------------------------------------------------------------

export interface HouseholdInput {
  clientReferenceId: string;
  /** `Household.memberCount`, `@NotNull`. */
  memberCount: number;
  lat: number;
  lng: number;
  /** Metres. HCM stores this as an `int`, so it is rounded on write. */
  accuracyM?: number;
  /** `address.locality.code` — the only part of the Boundary HCM persists. */
  boundaryCode?: string;
  landmark?: string;
}

export interface HouseholdRecord {
  /** Server id from idgen. */
  id: string;
  clientReferenceId: string;
  memberCount: number;
  lat?: number;
  lng?: number;
  boundaryCode?: string;
}

export interface IndividualInput {
  clientReferenceId: string;
  /** `name.givenName`. HCM requires the `name` object but no sub-field. */
  name: string;
  /** `MALE | FEMALE | OTHER | TRANSGENDER`, case-sensitive. */
  gender?: string;
  /** Years, as spoken. Converted to `dateOfBirth` (`dd/MM/yyyy`) on the way out. */
  age?: number;
}

export interface IndividualRecord {
  /** Server UUID. */
  id: string;
  /** The formatted idgen id. Distinct from `id`, and never read aloud. */
  individualId?: string;
  clientReferenceId: string;
  name: string;
}

export interface MemberInput {
  /** Mandatory here, unlike household and individual (`HmRequiredLinkValidator`). */
  clientReferenceId: string;
  householdClientReferenceId: string;
  householdId?: string;
  individualClientReferenceId: string;
  individualId?: string;
  /**
   * The first member created for a new household MUST be the head, or HCM
   * rejects the request with `HOUSEHOLD_DOES_NOT_HAVE_A_HEAD`.
   */
  isHeadOfHousehold: boolean;
}

export interface MemberRecord {
  id: string;
  clientReferenceId: string;
  householdId?: string;
  individualId?: string;
  isHeadOfHousehold: boolean;
}

// ---------------------------------------------------------------------------
// Project writes
// ---------------------------------------------------------------------------

export interface BeneficiaryInput {
  clientReferenceId: string;
  projectId: string;
  /**
   * The household's or the individual's client reference, depending on the
   * project type's `beneficiaryType`. The request does not say which — HCM
   * resolves it from the project (specs/SUMMARY.md section c).
   */
  beneficiaryClientReferenceId: string;
  beneficiaryId?: string;
  /** Epoch ms. Not auto-populated by HCM, so always send the visit time. */
  dateOfRegistration: number;
}

export interface BeneficiaryRecord {
  id: string;
  clientReferenceId: string;
  projectId: string;
}

/**
 * The 13 values of HCM's `TaskStatus` enum. A closed Java enum, not MDMS data,
 * whatever the checked-in OpenAPI says. An unknown string deserialises to null
 * and surfaces as "status must not be null", which is baffling to debug, so
 * this type exists to make a typo a compile error instead.
 */
export type HcmTaskStatus =
  | 'ADMINISTRATION_FAILED'
  | 'ADMINISTRATION_SUCCESS'
  | 'BENEFICIARY_REFUSED'
  | 'CLOSED_HOUSEHOLD'
  | 'DELIVERED'
  | 'NOT_ADMINISTERED'
  | 'INELIGIBLE'
  | 'BENEFICIARY_DIED'
  | 'BENEFICIARY_MIGRATED'
  | 'BENEFICIARY_ABSENT'
  | 'BENEFICIARY_REFERRED'
  | 'VISITED'
  | 'VACCINATED_ELSEWHERE';

export interface TaskResourceInput {
  productVariantId: string;
  /** A Double in Java, bigint in the DB. Send whole numbers. */
  quantity: number;
  isDelivered: boolean;
  /** ≤1000 chars. The DB column is still named `reasonIfNotDelivered`. */
  deliveryComment?: string;
  clientReferenceId?: string;
}

export interface TaskInput {
  clientReferenceId: string;
  projectId: string;
  projectBeneficiaryClientReferenceId: string;
  projectBeneficiaryId?: string;
  status: HcmTaskStatus;
  /** Epoch ms. Dastak's "served on" — there is no `actualDeliveryDate`. */
  actualStartDate: number;
  actualEndDate?: number;
  /**
   * Coupled to `status` in BOTH directions: a status in HCM's no-resource list
   * must carry none, any other status must carry some. Getting it backwards is
   * a non-recoverable rejection.
   */
  resources: TaskResourceInput[];
  lat?: number;
  lng?: number;
  boundaryCode?: string;
  /** Scenario id, SOP gaps, confidence — anything HCM has no field for. */
  additionalFields?: Record<string, string>;
}

export interface TaskRecord {
  id: string;
  clientReferenceId: string;
  status: HcmTaskStatus;
  projectBeneficiaryId?: string;
  /**
   * What was handed over. Present on a task read back through `findVisit`,
   * absent on the create response — which is why "the right SPAQ reached the
   * right child" can only be proved by reading, never by writing.
   */
  resources?: Array<{ productVariantId: string; quantity: number; isDelivered: boolean }>;
}

export interface ReferralInput {
  clientReferenceId: string;
  /** `HFReferral.symptom`, `@NotNull @Size(2,256)` — a singular String. */
  symptom: string;
  /** Free text, `@Size(max=100)`, unvalidated. The individual id or its ref. */
  beneficiaryId?: string;
  /** Existence is checked live if sent, so omit it rather than guess. */
  projectId?: string;
  /** The child's eligibility checklist answers, by question code. Omitted when empty. */
  additionalFields?: Record<string, string>;
}

export interface ReferralRecord {
  id: string;
  clientReferenceId: string;
  symptom: string;
}

// ---------------------------------------------------------------------------
// Reading a recorded household, for a revisit
// ---------------------------------------------------------------------------

export interface ExistingMember {
  individual: IndividualRecord;
  isHeadOfHousehold: boolean;
  /** This project's beneficiary for the person, if they have one. */
  beneficiary: BeneficiaryRecord | null;
  /** True when a successful delivery is already recorded for them. */
  dosed: boolean;
}

export interface ExistingHousehold {
  household: HouseholdRecord;
  members: ExistingMember[];
}

// ---------------------------------------------------------------------------
// Proximity search — the duplicate check's only HCM dependency
// ---------------------------------------------------------------------------

export interface NearbyHousehold {
  id: string;
  clientReferenceId?: string;
  memberCount?: number;
  lat?: number;
  lng?: number;
  /**
   * Metres from the probe point. HCM returns results ordered by distance but
   * not the distance itself, so this is computed client-side from the
   * household's own coordinates.
   */
  distanceM?: number;
  boundaryCode?: string;
}

// ---------------------------------------------------------------------------
// writeVisit and writeSkip
// ---------------------------------------------------------------------------

/**
 * What one child under five left behind in HCM.
 *
 * One of these per `DeliveryLine`. The campaign's `beneficiaryType` is
 * `INDIVIDUAL`, so each child gets its **own** `ProjectBeneficiary`, and then
 * either a task (delivered / refused / absent) or a referral (referred) or
 * nothing at all (not_due — registered, no dose owed).
 */
export interface ChildReceipt {
  /** Index into `VisitResult.individuals`. */
  individualIndex: number;
  /** The child's name, so a receipt can be read without the VisitResult. */
  name: string;
  status: DeliveryLine['status'];
  /** "SPAQ 1" / "SPAQ 2". Absent on a line that owes no dose. */
  product?: string;
  beneficiary: BeneficiaryRecord | null;
  /** Null for `referred` (HCM writes no task) and for `not_due`. */
  task: TaskRecord | null;
  /** Set only for `referred`. */
  referral: ReferralRecord | null;
  /**
   * True when every record this child needed was already in HCM under the
   * same `clientReferenceId` — i.e. this was a resend, and nothing new was
   * created. The resend path depends on it being visible, not silent.
   */
  alreadyPresent: boolean;
}

/**
 * What a filed visit left behind in HCM. Returned rather than logged, because
 * the readback and the report both need to name the records by id.
 */
export interface VisitReceipt {
  visitId: string;
  household: HouseholdRecord | null;
  individuals: IndividualRecord[];
  members: MemberRecord[];
  /** One entry per child under five, in `individualIndex` order. */
  children: ChildReceipt[];
  /** Steps deliberately not written, and why. Shown in the report, not aloud. */
  notes: string[];
}

/**
 * What a skipped door left behind.
 *
 * The same five records the reference app's `closeHouseholdRegistration`
 * transformer writes, and in the same order: household, head individual,
 * member, beneficiary, `CLOSED_HOUSEHOLD` task with no resources.
 */
export interface SkipReceipt {
  visitId: string;
  household: HouseholdRecord | null;
  head: IndividualRecord | null;
  member: MemberRecord | null;
  beneficiary: BeneficiaryRecord | null;
  task: TaskRecord | null;
  alreadyPresent: boolean;
  notes: string[];
}

/**
 * Everything HCM holds for one visit id, found by `clientReferenceId`.
 *
 * Two callers, and the second is the reason it is on the interface rather
 * than in the test: `test:hcm` uses it to prove a visit landed with the right
 * per-child statuses, and a resend uses it to report the ids of records that
 * came back `DUPLICATE_ENTITY` and therefore carry no id in their response.
 */
export interface VisitLookup {
  household: HouseholdRecord | null;
  individuals: IndividualRecord[];
  /** Household members, found by `clientReferenceId` like everything else. */
  members: MemberRecord[];
  beneficiaries: BeneficiaryRecord[];
  tasks: TaskRecord[];
  referrals: ReferralRecord[];
}

// ---------------------------------------------------------------------------
// The interface
// ---------------------------------------------------------------------------

export interface HcmClient {
  /** Which implementation answered. `/api/health` reports this. */
  readonly kind: 'fixture' | 'live';

  /**
   * A user token for `TENANT`. Cached until shortly before it expires.
   * A failed login throws an `HcmError` naming the reason, never a bare 401.
   */
  getToken(): Promise<HcmToken>;

  createHousehold(input: HouseholdInput): Promise<HouseholdRecord>;
  createIndividual(input: IndividualInput): Promise<IndividualRecord>;
  addMember(input: MemberInput): Promise<MemberRecord>;
  createBeneficiary(input: BeneficiaryInput): Promise<BeneficiaryRecord>;
  createTask(input: TaskInput): Promise<TaskRecord>;
  createReferral(input: ReferralInput): Promise<ReferralRecord>;

  /** A household by its HCM `id`, with its members; null when there is none. */
  readHousehold(householdId: string): Promise<ExistingHousehold | null>;

  /**
   * Households within `radiusM` metres of a point.
   *
   * METRES IN, KILOMETRES ON THE WIRE. HCM's `HouseholdSearch.searchRadius` is
   * in kilometres — the distance formula uses 6371.4, the Earth's radius in km
   * — so 30 m goes out as `0.03`. Getting this wrong by a factor of 1000 makes
   * every door in the district a possible match. The conversion happens once,
   * in `live.ts`, and nowhere else.
   *
   * `boundaryCode` narrows the search to one locality. It is optional because
   * nobody at a door knows it, and it matters because a radius search without
   * one takes 5.5 seconds against tenant `kb` while the same search with one
   * takes 50 ms — there is no index on latitude and longitude, and there is
   * one on locality. See `duplicate/hints.ts`.
   */
  searchHouseholdsNear(
    lat: number,
    lng: number,
    radiusM: number,
    boundaryCode?: string,
  ): Promise<NearbyHousehold[]>;

  /**
   * File a whole visit, in HCM's required order:
   * individuals → household → members → then, **per child under five**,
   * beneficiary → task *or* referral.
   *
   * Sequential and awaited at each step, not fanned out: the member create
   * resolves its parents by `clientReferenceId`, and with
   * `household.member.relationship.validation` off a member whose parents have
   * not landed yet persists with its links silently unset — a data-quality
   * failure that never surfaces as an error. The same ordering constraint
   * binds the per-child pairs, because `project.relationship.validation` is ON
   * in this sandbox: a task whose beneficiary has not landed is rejected.
   *
   * Idempotent. Every `clientReferenceId` is derived from `capture.visitId`
   * and the child's `individualIndex`, so a resend after a dropped connection
   * re-walks the same records and creates nothing new.
   */
  writeVisit(capture: VisitCapture, result: VisitResult): Promise<VisitReceipt>;

  /**
   * File a skipped door — a closed household.
   *
   * Written the way the reference app's `closeHouseholdRegistration`
   * transformer writes it: household, one individual carrying `headName`,
   * a member flagged head, a beneficiary, and a `CLOSED_HOUSEHOLD` task with
   * no resources. **No reason goes to HCM**: the SMC campaign has no reasons
   * configured on the closed-household outcome and no comment field to put
   * one in, so `SkipRecord.reason` and `spokenReason` live only in Dastak's
   * own record.
   */
  writeSkip(skip: SkipRecord): Promise<SkipReceipt>;

  /**
   * Everything HCM holds for a visit id, found by `clientReferenceId`.
   *
   * `maxIndividuals` bounds how many per-child references are asked for; the
   * searches take arrays, so the whole lookup is six calls whatever it is.
   * `writeVisit` and `writeSkip` call it first, so a resend continues from
   * the first record not yet saved instead of creating everything again.
   */
  findVisit(visitId: string, maxIndividuals?: number): Promise<VisitLookup>;
}

/**
 * Anything HCM refused, with enough context to say it out loud.
 *
 * Never carries a request body: those hold the auth token and, on a login
 * failure, the password.
 */
export class HcmError extends Error {
  constructor(
    message: string,
    readonly step: string,
    readonly httpStatus?: number,
    /** HCM's own error code, e.g. `DUPLICATE_ENTITY`, when it gave one. */
    readonly code?: string,
  ) {
    super(message);
    this.name = 'HcmError';
  }
}
