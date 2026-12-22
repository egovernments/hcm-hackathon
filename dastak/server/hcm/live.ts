/**
 * The real HCM client, against the sandbox at `HCM_URL`.
 *
 * Everything here is written against what the sandbox actually does, not only
 * what the Java models say. Where the two disagree, the disagreement is in a
 * comment, because the next person to read this will have `specs/SUMMARY.md`
 * open beside it:
 *
 * - **MDMS is at `/mdms-v2/v2/_search`.** `/egov-mdms-service/v2/_search`,
 *   which `SUMMARY.md` section f recommends, is an nginx 404 at this gateway.
 * - **Household `_search` answers under the key `Households`, plural**, while
 *   the create answers under `Household`, singular.
 * - **`/project/v2/_search` is 401 for our user** while `/project/v1/_search`
 *   is fine, so project reads use v1.
 * - **`/project/v1/_search` rejects a tenant-only filter** with
 *   `PROJECT_SEARCH_FIELDS`; it needs at least one real field.
 *
 * Paths are hardcoded rather than read from `HCM-SERVICE-REGISTRY`. The
 * registry is the right source and `SUMMARY.md` says so, but no registry
 * record exists to verify the shape against, and a wrong guess at the registry
 * shape would break every call rather than one.
 */

import type { VisitCapture, VisitResult } from '../../contracts';
import { loadTenantConfig } from '../../config';
import type {
  BeneficiaryInput,
  BeneficiaryRecord,
  HcmClient,
  HcmToken,
  HcmUserInfo,
  HouseholdInput,
  HouseholdRecord,
  IndividualInput,
  IndividualRecord,
  MemberInput,
  MemberRecord,
  NearbyHousehold,
  ReferralInput,
  ReferralRecord,
  TaskInput,
  TaskRecord,
  VisitReceipt,
} from './client';
import { HcmError } from './client';
import { distanceMetres } from './geo';
import { hcmFormPost, hcmPost } from './http';
import { clientRef, REF_SUFFIX } from './refs';

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

export const HCM_PATHS = {
  token: '/user/oauth/token',
  householdCreate: '/household/v1/_create',
  householdSearch: '/household/v1/_search',
  memberCreate: '/household/member/v1/_create',
  individualCreate: '/individual/v1/_create',
  individualSearch: '/individual/v1/_search',
  beneficiaryCreate: '/project/beneficiary/v1/_create',
  beneficiarySearch: '/project/beneficiary/v1/_search',
  taskCreate: '/project/task/v1/_create',
  taskSearch: '/project/task/v1/_search',
  referralCreate: '/referralmanagement/hf-referral/v1/_create',
  referralSearch: '/referralmanagement/hf-referral/v1/_search',
  projectSearch: '/project/v1/_search',
  projectStaffSearch: '/project/staff/v1/_search',
  productVariantSearch: '/product/variant/v1/_search',
  productSearch: '/product/v1/_search',
  boundarySearch: '/boundary-service/boundary/_search',
  boundaryRelationships: '/boundary-service/boundary-relationships/_search',
  boundaryHierarchy: '/boundary-service/boundary-hierarchy-definition/_search',
  mdmsSearch: '/mdms-v2/v2/_search',
} as const;

/**
 * `Authorization: Basic ZWdvdi11c2VyLWNsaWVudDo=` — client id
 * `egov-user-client` with an empty secret. Not a credential of ours: it is a
 * public constant in the eGov source and in every client in the repo.
 */
const OAUTH_BASIC = 'Basic ZWdvdi11c2VyLWNsaWVudDo=';

/** Re-mint this long before expiry rather than discovering it mid-visit. */
const TOKEN_REFRESH_MARGIN_MS = 5 * 60 * 1000;

// ---------------------------------------------------------------------------
// Metres → kilometres
// ---------------------------------------------------------------------------

/**
 * HCM's `HouseholdSearch.searchRadius` is in KILOMETRES.
 *
 * The distance formula behind it uses 6371.4 — the Earth's radius in km — and
 * the field's own javadoc says "Kilometer". Dastak thinks in metres
 * everywhere else, because a doorway is 30 m from the last one, not 0.03 of
 * anything. **So 30 m goes on the wire as 0.03.** A factor-of-1000 error here
 * makes every door in the district a possible match, which is why the
 * conversion lives in exactly one function.
 */
export function metresToSearchRadiusKm(radiusM: number): number {
  return radiusM / 1000;
}

// ---------------------------------------------------------------------------
// Wire shapes we read back
// ---------------------------------------------------------------------------

interface TokenResponse {
  access_token?: string;
  expires_in?: number;
  UserRequest?: {
    id?: number;
    uuid?: string;
    userName?: string;
    name?: string;
    tenantId?: string;
    roles?: Array<{ id?: number; name?: string; code?: string; tenantId?: string }>;
  };
}

interface WireAddress {
  latitude?: number;
  longitude?: number;
  locality?: { code?: string } | null;
}

interface WireHousehold {
  id?: string;
  clientReferenceId?: string;
  memberCount?: number;
  address?: WireAddress | null;
}

interface WireIndividual {
  id?: string;
  individualId?: string;
  clientReferenceId?: string;
  name?: { givenName?: string } | null;
}

interface WireMember {
  id?: string;
  clientReferenceId?: string;
  householdId?: string;
  individualId?: string;
  isHeadOfHousehold?: boolean;
}

interface WireBeneficiary {
  id?: string;
  clientReferenceId?: string;
  projectId?: string;
}

interface WireTask {
  id?: string;
  clientReferenceId?: string;
  status?: string;
  projectBeneficiaryId?: string;
}

interface WireReferral {
  id?: string;
  clientReferenceId?: string;
  symptom?: string;
}

/**
 * The sandbox is inconsistent about whether a response key is singular or
 * plural — household create answers `Household`, household search answers
 * `Households` — and the bulk endpoints answer with neither. Take the first
 * key that holds anything rather than hardcoding one and getting a silent
 * `undefined` that only surfaces three calls later.
 */
function pick<T>(body: unknown, ...keys: string[]): T | undefined {
  const record = body as Record<string, unknown> | null;
  if (!record) return undefined;
  for (const key of keys) {
    const value = record[key];
    if (Array.isArray(value)) {
      if (value.length) return value[0] as T;
    } else if (value !== undefined && value !== null) {
      return value as T;
    }
  }
  return undefined;
}

function pickAll<T>(body: unknown, ...keys: string[]): T[] {
  const record = body as Record<string, unknown> | null;
  if (!record) return [];
  for (const key of keys) {
    const value = record[key];
    if (Array.isArray(value)) return value as T[];
  }
  return [];
}

// ---------------------------------------------------------------------------
// The client
// ---------------------------------------------------------------------------

export interface LiveHcmClientOptions {
  baseUrlTenant?: string;
  username?: string;
  password?: string;
}

export class LiveHcmClient implements HcmClient {
  readonly kind = 'live' as const;

  private readonly tenantId: string;
  private readonly username: string;
  private readonly password: string;

  private token: HcmToken | undefined;
  /** In-flight login, so a burst of calls mints one token rather than five. */
  private pending: Promise<HcmToken> | undefined;

  constructor(options: LiveHcmClientOptions = {}) {
    this.tenantId = options.baseUrlTenant ?? process.env.TENANT ?? 'kb';
    this.username = options.username ?? process.env.HCM_USERNAME ?? '';
    this.password = options.password ?? process.env.HCM_PASSWORD ?? '';
  }

  // -- auth ----------------------------------------------------------------

  async getToken(): Promise<HcmToken> {
    if (this.token && this.token.expiresAt - TOKEN_REFRESH_MARGIN_MS > Date.now()) {
      return this.token;
    }
    this.pending ??= this.login().finally(() => {
      this.pending = undefined;
    });
    return this.pending;
  }

  private async login(): Promise<HcmToken> {
    if (!this.username || !this.password) {
      throw new HcmError(
        'login: HCM_USERNAME and HCM_PASSWORD must both be set in .env',
        'login',
      );
    }

    const body = await hcmFormPost<TokenResponse>(
      HCM_PATHS.token,
      {
        username: this.username,
        password: this.password,
        userType: 'EMPLOYEE',
        tenantId: this.tenantId,
        scope: 'read',
        grant_type: 'password',
      },
      'login',
      { Authorization: OAUTH_BASIC },
    );

    const user = body.UserRequest;
    if (!body.access_token || !user?.uuid) {
      // A 200 with no uuid is not a usable login: household, individual and
      // project all dereference `userInfo.uuid` without a null guard, so this
      // would surface three calls later as an opaque 500.
      throw new HcmError(
        `login: HCM answered 200 but ${!body.access_token ? 'without an access_token' : 'without a user uuid'}`,
        'login',
      );
    }

    this.token = {
      accessToken: body.access_token,
      userInfo: {
        ...(user.id !== undefined ? { id: user.id } : {}),
        uuid: user.uuid,
        ...(user.userName ? { userName: user.userName } : {}),
        ...(user.name ? { name: user.name } : {}),
        // `UserRequest` does not return `type`, but the individual service's
        // ABAC path reads it. Omitting it is an opaque failure on that path.
        type: 'EMPLOYEE',
        tenantId: user.tenantId ?? this.tenantId,
        roles: user.roles ?? [],
      },
      // `expires_in` is seconds. The sandbox issues 7-day tokens.
      expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000,
    };
    return this.token;
  }

  /**
   * The `RequestInfo` envelope every HCM POST needs.
   *
   * `userInfo` is populated in full, always. It carries no bean validation
   * anywhere, but household, individual and project each dereference
   * `userInfo.uuid` with no null guard, so omitting it is a 500 rather than a
   * validation error — and the gateway does not fill it in for us (see the
   * report's answer to open question 6).
   */
  private async requestInfo(action: string): Promise<Record<string, unknown>> {
    const token = await this.getToken();
    const ts = Date.now();
    return {
      apiId: 'dastak',
      ver: '.01',
      ts,
      action,
      did: '1',
      key: '1',
      msgId: `${ts}|en_IN`,
      authToken: token.accessToken,
      userInfo: token.userInfo as unknown as HcmUserInfo,
    };
  }

  /** `tenantId`, `limit` and `offset` are `@NotNull` on every search. */
  private searchParams(limit = 100, offset = 0): Record<string, string | number> {
    return { tenantId: this.tenantId, limit, offset };
  }

  // -- registry writes -----------------------------------------------------

  async createHousehold(input: HouseholdInput): Promise<HouseholdRecord> {
    const body = {
      RequestInfo: await this.requestInfo('_create'),
      Household: {
        tenantId: this.tenantId,
        clientReferenceId: input.clientReferenceId,
        memberCount: input.memberCount,
        householdType: 'FAMILY',
        address: {
          // `@NotNull` on the nested Address too, separately from the
          // household's own tenantId.
          tenantId: this.tenantId,
          type: 'PERMANENT',
          latitude: input.lat,
          longitude: input.lng,
          // Stored as an `int` column even though the model is a Double, so
          // this is rounded on write whatever we send.
          locationAccuracy: input.accuracyM ?? 0,
          ...(input.landmark ? { landmark: input.landmark } : {}),
          // Only `locality.code` is persisted; everything else on the Boundary
          // object is dropped. It is checked against the boundary service, and
          // if that service errors the whole request fails — so send it only
          // when we have a code we believe in.
          ...(input.boundaryCode ? { locality: { code: input.boundaryCode } } : {}),
        },
      },
    };

    const res = await hcmPost<unknown>(HCM_PATHS.householdCreate, body, 'create household', {
      params: { tenantId: this.tenantId },
    });
    const wire = pick<WireHousehold>(res, 'Household', 'Households');
    if (!wire?.id) throw new HcmError('create household: no id in the response', 'create household');

    return {
      id: wire.id,
      clientReferenceId: wire.clientReferenceId ?? input.clientReferenceId,
      memberCount: wire.memberCount ?? input.memberCount,
      lat: wire.address?.latitude ?? input.lat,
      lng: wire.address?.longitude ?? input.lng,
      ...(input.boundaryCode ? { boundaryCode: input.boundaryCode } : {}),
    };
  }

  async createIndividual(input: IndividualInput): Promise<IndividualRecord> {
    const body = {
      RequestInfo: await this.requestInfo('_create'),
      Individual: {
        tenantId: this.tenantId,
        clientReferenceId: input.clientReferenceId,
        name: { givenName: input.name },
        ...(input.gender ? { gender: input.gender } : {}),
        ...(input.age !== undefined ? { dateOfBirth: dateOfBirthFromAge(input.age) } : {}),
        // `identifiers` is deliberately omitted: HCM auto-creates a
        // SYSTEM_GENERATED one holding the formatted individual id.
      },
    };

    const res = await hcmPost<unknown>(HCM_PATHS.individualCreate, body, 'create individual', {
      params: { tenantId: this.tenantId },
    });
    const wire = pick<WireIndividual>(res, 'Individual', 'Individuals');
    if (!wire?.id) {
      throw new HcmError('create individual: no id in the response', 'create individual');
    }

    return {
      id: wire.id,
      // `individualId` is the formatted idgen value and is NOT `id`. Both are
      // system-generated and neither is ever read aloud at a door.
      ...(wire.individualId ? { individualId: wire.individualId } : {}),
      clientReferenceId: wire.clientReferenceId ?? input.clientReferenceId,
      name: wire.name?.givenName ?? input.name,
    };
  }

  async addMember(input: MemberInput): Promise<MemberRecord> {
    const body = {
      RequestInfo: await this.requestInfo('_create'),
      HouseholdMember: {
        tenantId: this.tenantId,
        // Mandatory here, unlike household and individual: a blank one passes
        // the API and then violates a NOT NULL column in the persister,
        // silently killing the whole batch.
        clientReferenceId: input.clientReferenceId,
        householdClientReferenceId: input.householdClientReferenceId,
        ...(input.householdId ? { householdId: input.householdId } : {}),
        individualClientReferenceId: input.individualClientReferenceId,
        ...(input.individualId ? { individualId: input.individualId } : {}),
        isHeadOfHousehold: input.isHeadOfHousehold,
        // `memberRelationships` is omitted on purpose: `relationshipType` is
        // validated against an MDMS master we do not have the codes for, and a
        // missing master fails the WHOLE request.
      },
    };

    const res = await hcmPost<unknown>(HCM_PATHS.memberCreate, body, 'add household member', {
      params: { tenantId: this.tenantId },
    });
    const wire = pick<WireMember>(res, 'HouseholdMember', 'HouseholdMembers');
    if (!wire?.id) {
      throw new HcmError('add household member: no id in the response', 'add household member');
    }

    return {
      id: wire.id,
      clientReferenceId: wire.clientReferenceId ?? input.clientReferenceId,
      ...(wire.householdId ? { householdId: wire.householdId } : {}),
      ...(wire.individualId ? { individualId: wire.individualId } : {}),
      isHeadOfHousehold: wire.isHeadOfHousehold ?? input.isHeadOfHousehold,
    };
  }

  // -- project writes ------------------------------------------------------

  async createBeneficiary(input: BeneficiaryInput): Promise<BeneficiaryRecord> {
    const body = {
      RequestInfo: await this.requestInfo('_create'),
      ProjectBeneficiary: {
        tenantId: this.tenantId,
        clientReferenceId: input.clientReferenceId,
        projectId: input.projectId,
        beneficiaryClientReferenceId: input.beneficiaryClientReferenceId,
        ...(input.beneficiaryId ? { beneficiaryId: input.beneficiaryId } : {}),
        // Not auto-populated by HCM, so this is the visit time or nothing.
        dateOfRegistration: input.dateOfRegistration,
      },
    };

    const res = await hcmPost<unknown>(HCM_PATHS.beneficiaryCreate, body, 'create beneficiary', {
      params: { tenantId: this.tenantId },
    });
    const wire = pick<WireBeneficiary>(res, 'ProjectBeneficiary', 'ProjectBeneficiaries');
    if (!wire?.id) {
      throw new HcmError('create beneficiary: no id in the response', 'create beneficiary');
    }

    return {
      id: wire.id,
      clientReferenceId: wire.clientReferenceId ?? input.clientReferenceId,
      projectId: wire.projectId ?? input.projectId,
    };
  }

  async createTask(input: TaskInput): Promise<TaskRecord> {
    const body = {
      RequestInfo: await this.requestInfo('_create'),
      Task: {
        tenantId: this.tenantId,
        clientReferenceId: input.clientReferenceId,
        projectId: input.projectId,
        projectBeneficiaryClientReferenceId: input.projectBeneficiaryClientReferenceId,
        ...(input.projectBeneficiaryId
          ? { projectBeneficiaryId: input.projectBeneficiaryId }
          : {}),
        status: input.status,
        // There is no `actualDeliveryDate`; "served on" is `actualStartDate`.
        actualStartDate: input.actualStartDate,
        ...(input.actualEndDate ? { actualEndDate: input.actualEndDate } : {}),
        resources: input.resources.map((resource) => ({
          tenantId: this.tenantId,
          productVariantId: resource.productVariantId,
          quantity: resource.quantity,
          isDelivered: resource.isDelivered,
          ...(resource.deliveryComment
            ? // The API field is `deliveryComment`; the DB column behind it is
              // still named `reasonIfNotDelivered`.
              { deliveryComment: resource.deliveryComment.slice(0, 1000) }
            : {}),
          ...(resource.clientReferenceId
            ? { clientReferenceId: resource.clientReferenceId }
            : {}),
        })),
        // ALWAYS sent, even with no coordinates. `Task.address` carries no
        // `@NotNull` and the model calls it optional, but the deployed service
        // dereferences it unconditionally: a task without one comes back as a
        // bare NullPointerException, not a validation error. Verified against
        // the sandbox on 2026-12-22 — a refusal task identical but for the
        // address failed, and succeeded the moment one was added.
        // `address.locality` really is optional; only the object is needed.
        address: {
          tenantId: this.tenantId,
          type: 'PERMANENT',
          ...(input.lat !== undefined ? { latitude: input.lat } : {}),
          ...(input.lng !== undefined ? { longitude: input.lng } : {}),
          ...(input.boundaryCode ? { locality: { code: input.boundaryCode } } : {}),
        },
        ...(input.additionalFields
          ? {
              // The escape hatch for everything HCM has no field for — the
              // scenario id, the SOP gaps, the brain's confidence. Both `key`
              // and `value` are `@NotNull` Strings.
              additionalFields: {
                schema: 'Task',
                version: 1,
                fields: Object.entries(input.additionalFields).map(([key, value]) => ({
                  key,
                  value: String(value),
                })),
              },
            }
          : {}),
      },
    };

    const res = await hcmPost<unknown>(HCM_PATHS.taskCreate, body, 'create task', {
      params: { tenantId: this.tenantId },
    });
    const wire = pick<WireTask>(res, 'Task', 'Tasks');
    if (!wire?.id) throw new HcmError('create task: no id in the response', 'create task');

    return {
      id: wire.id,
      clientReferenceId: wire.clientReferenceId ?? input.clientReferenceId,
      status: (wire.status as TaskRecord['status']) ?? input.status,
      ...(wire.projectBeneficiaryId ? { projectBeneficiaryId: wire.projectBeneficiaryId } : {}),
    };
  }

  async createReferral(input: ReferralInput): Promise<ReferralRecord> {
    const body = {
      RequestInfo: await this.requestInfo('_create'),
      HFReferral: {
        tenantId: this.tenantId,
        clientReferenceId: input.clientReferenceId,
        // A singular String, not a list, and `@NotNull @Size(2,256)`.
        symptom: input.symptom,
        ...(input.beneficiaryId ? { beneficiaryId: input.beneficiaryId } : {}),
        // `projectId` and `projectFacilityId` existence checks are ALWAYS live
        // for HFReferral — not gated behind a validation flag — so a wrong id
        // is a hard rejection while omitting it is fine.
        ...(input.projectId ? { projectId: input.projectId } : {}),
      },
    };

    const res = await hcmPost<unknown>(HCM_PATHS.referralCreate, body, 'create referral', {
      params: { tenantId: this.tenantId },
    });
    const wire = pick<WireReferral>(res, 'HFReferral', 'HFReferrals');
    if (!wire?.id) throw new HcmError('create referral: no id in the response', 'create referral');

    return {
      id: wire.id,
      clientReferenceId: wire.clientReferenceId ?? input.clientReferenceId,
      symptom: wire.symptom ?? input.symptom,
    };
  }

  // -- reads ---------------------------------------------------------------

  async searchHouseholdsNear(
    lat: number,
    lng: number,
    radiusM: number,
    boundaryCode?: string,
  ): Promise<NearbyHousehold[]> {
    const body = {
      RequestInfo: await this.requestInfo('_search'),
      Household: {
        latitude: lat,
        longitude: lng,
        // METRES IN, KILOMETRES OUT. See `metresToSearchRadiusKm`.
        searchRadius: metresToSearchRadiusKm(radiusM),
        // The JSON key is `boundaryCode` while the Java field is
        // `localityCode` — deliberate upstream, because the query builder
        // reflects on the field name to reach `address.localitycode`.
        // Proximity mode still engages: it needs lat, lng and radius all
        // non-null, which they are, and the boundary is simply another
        // predicate. Without it this query is a hundred times slower.
        ...(boundaryCode ? { boundaryCode } : {}),
      },
    };

    const res = await hcmPost<unknown>(HCM_PATHS.householdSearch, body, 'search households near', {
      params: { ...this.searchParams(), includeDeleted: false },
    });

    // Results arrive ordered by distance ascending, but the distance itself is
    // not in the response, so it is recomputed here from the coordinates HCM
    // returned — which is what the readback says out loud.
    return pickAll<WireHousehold>(res, 'Households', 'Household')
      .filter((wire): wire is WireHousehold & { id: string } => Boolean(wire.id))
      .map((wire) => {
        const hLat = wire.address?.latitude;
        const hLng = wire.address?.longitude;
        return {
          id: wire.id,
          ...(wire.clientReferenceId ? { clientReferenceId: wire.clientReferenceId } : {}),
          ...(wire.memberCount !== undefined ? { memberCount: wire.memberCount } : {}),
          ...(hLat !== undefined && hLat !== null ? { lat: hLat } : {}),
          ...(hLng !== undefined && hLng !== null ? { lng: hLng } : {}),
          ...(typeof hLat === 'number' && typeof hLng === 'number'
            ? { distanceM: distanceMetres(lat, lng, hLat, hLng) }
            : {}),
          ...(wire.address?.locality?.code ? { boundaryCode: wire.address.locality.code } : {}),
        };
      });
  }

  /**
   * One household by its `clientReferenceId`.
   *
   * Used to make writes idempotent: the smoke test finds its own household
   * rather than creating a second one on every run. Note that searching by
   * `clientReferenceId` alone short-circuits HCM's `isSearchByIdOnly` path, so
   * a radius sent alongside it would be silently ignored — which is exactly
   * what we want here and a trap anywhere else.
   */
  async findHouseholdByRef(clientReferenceId: string): Promise<HouseholdRecord | null> {
    const res = await hcmPost<unknown>(
      HCM_PATHS.householdSearch,
      {
        RequestInfo: await this.requestInfo('_search'),
        Household: { clientReferenceId: [clientReferenceId] },
      },
      'find household by reference',
      { params: { ...this.searchParams(10), includeDeleted: false } },
    );

    const wire = pick<WireHousehold>(res, 'Households', 'Household');
    if (!wire?.id) return null;
    return {
      id: wire.id,
      clientReferenceId: wire.clientReferenceId ?? clientReferenceId,
      memberCount: wire.memberCount ?? 0,
      ...(wire.address?.latitude !== undefined && wire.address.latitude !== null
        ? { lat: wire.address.latitude }
        : {}),
      ...(wire.address?.longitude !== undefined && wire.address.longitude !== null
        ? { lng: wire.address.longitude }
        : {}),
      ...(wire.address?.locality?.code ? { boundaryCode: wire.address.locality.code } : {}),
    };
  }

  /** One individual by its `clientReferenceId`, for the same reason. */
  async findIndividualByRef(clientReferenceId: string): Promise<IndividualRecord | null> {
    const res = await hcmPost<unknown>(
      HCM_PATHS.individualSearch,
      {
        RequestInfo: await this.requestInfo('_search'),
        Individual: { clientReferenceId: [clientReferenceId] },
      },
      'find individual by reference',
      { params: { ...this.searchParams(10), includeDeleted: false } },
    );

    const wire = pick<WireIndividual>(res, 'Individual', 'Individuals');
    if (!wire?.id) return null;
    return {
      id: wire.id,
      ...(wire.individualId ? { individualId: wire.individualId } : {}),
      clientReferenceId: wire.clientReferenceId ?? clientReferenceId,
      name: wire.name?.givenName ?? '',
    };
  }

  /**
   * A raw authenticated POST, for reads the interface does not cover —
   * projects, product variants, boundaries, MDMS.
   *
   * Exposed because `config/`'s live overlay and the smoke test both need them
   * and neither should be building its own `RequestInfo`.
   */
  async rawPost<T>(
    path: string,
    entity: Record<string, unknown>,
    step: string,
    params: Record<string, string | number | boolean> = {},
    action = '_search',
  ): Promise<T> {
    return hcmPost<T>(
      path,
      { RequestInfo: await this.requestInfo(action), ...entity },
      step,
      { params },
    );
  }

  // -- writeVisit ----------------------------------------------------------

  /**
   * File a whole visit.
   *
   * Order is Individual → Household → HouseholdMember → ProjectBeneficiary →
   * Task → HFReferral, each awaited before the next. The member create
   * resolves its parents by `clientReferenceId`, and with
   * `household.member.relationship.validation` off a member whose parents have
   * not landed yet persists with its links silently unset — a data-quality
   * failure that never surfaces as an error. Sequential is the point.
   */
  async writeVisit(capture: VisitCapture, result: VisitResult): Promise<VisitReceipt> {
    const config = loadTenantConfig(this.tenantId);
    const notes: string[] = [];
    const startedAt = Date.parse(capture.startedAt) || Date.now();
    const endedAt = Date.parse(capture.endedAt) || startedAt;

    const individuals: IndividualRecord[] = [];
    for (const [index, person] of result.individuals.entries()) {
      individuals.push(
        await this.createIndividual({
          clientReferenceId: clientRef(capture.visitId, REF_SUFFIX.individual(index)),
          name: person.name,
          ...(person.gender ? { gender: person.gender } : {}),
          ...(person.age !== undefined ? { age: person.age } : {}),
        }),
      );
    }

    const household = await this.createHousehold({
      clientReferenceId: clientRef(capture.visitId, REF_SUFFIX.household),
      memberCount: result.household.memberCount,
      lat: result.household.lat,
      lng: result.household.lng,
      accuracyM: capture.gps.accuracyM,
      ...(result.household.boundaryCode ? { boundaryCode: result.household.boundaryCode } : {}),
      ...(result.household.landmark ? { landmark: result.household.landmark } : {}),
    });

    const members: MemberRecord[] = [];
    for (const [index, person] of result.individuals.entries()) {
      const individual = individuals[index];
      if (!individual) continue;
      members.push(
        await this.addMember({
          clientReferenceId: clientRef(capture.visitId, REF_SUFFIX.member(index)),
          householdClientReferenceId: household.clientReferenceId,
          householdId: household.id,
          individualClientReferenceId: individual.clientReferenceId,
          individualId: individual.id,
          isHeadOfHousehold: person.isHead,
        }),
      );
    }

    // Which record the beneficiary points at is decided by the project type's
    // `beneficiaryType`, not by the request — and tenant kb's SMC project is
    // INDIVIDUAL, so this is the head individual, not the household.
    const head = individuals[result.individuals.findIndex((person) => person.isHead)] ?? individuals[0];
    const beneficiaryTarget = head ?? null;
    if (!beneficiaryTarget) {
      notes.push('no individuals in the result: no beneficiary and no task were written');
      return {
        visitId: capture.visitId,
        household,
        individuals,
        members,
        beneficiary: null,
        task: null,
        referrals: [],
        notes,
      };
    }

    const beneficiary = await this.createBeneficiary({
      clientReferenceId: clientRef(capture.visitId, REF_SUFFIX.beneficiary),
      projectId: config.projectId,
      beneficiaryClientReferenceId: beneficiaryTarget.clientReferenceId,
      beneficiaryId: beneficiaryTarget.id,
      dateOfRegistration: endedAt,
    });

    const outcome = config.hcmOutcomes[result.hcmOutcome];
    let task: TaskRecord | null = null;
    if (!outcome?.taskStatus) {
      // `referred` is the one outcome with no task. `BENEFICIARY_REFERRED`
      // exists in the enum but nothing in HCM or the reference app writes it.
      notes.push(`${result.hcmOutcome}: no task written (the outcome maps to no task status)`);
    } else {
      task = await this.createTask({
        clientReferenceId: clientRef(capture.visitId, REF_SUFFIX.task),
        projectId: config.projectId,
        projectBeneficiaryClientReferenceId: beneficiary.clientReferenceId,
        projectBeneficiaryId: beneficiary.id,
        status: outcome.taskStatus as TaskRecord['status'],
        actualStartDate: startedAt,
        actualEndDate: endedAt,
        // Resources and status are coupled in BOTH directions, so this follows
        // the tenant config rather than whatever the delivery lines happen to
        // hold. Sending the wrong one is a non-recoverable rejection.
        // Delivery lines are per child now (one SPAQ blister each); the
        // variant id is resolved from the tenant's product list by name.
        // No deliveryComment: the SMC campaign has no comment fields, so
        // refusalReason / recipientName stay in Dastak's own record.
        resources:
          outcome.resources === 'empty'
            ? []
            : result.delivery
                .filter((line) => line.status !== 'not_due')
                .map((line) => ({
                  productVariantId:
                    config.products.find(
                      (p) => p.name.toLowerCase() === line.product.toLowerCase(),
                    )?.productVariantId ?? line.product,
                  quantity: 1,
                  isDelivered: line.status === 'delivered',
                })),
        lat: result.household.lat,
        lng: result.household.lng,
        ...(result.household.boundaryCode ? { boundaryCode: result.household.boundaryCode } : {}),
        additionalFields: {
          scenario: result.scenario.id,
          scenarioConfidence: result.scenario.confidence.toFixed(2),
          round: String(capture.round),
          sopMissed: String(result.sop.filter((check) => check.status === 'missed').length),
        },
      });
    }

    const referrals: ReferralRecord[] = [];
    if (result.hcmOutcome === 'referred') {
      referrals.push(
        await this.createReferral({
          clientReferenceId: clientRef(capture.visitId, REF_SUFFIX.referral(0)),
          symptom: config.referral.fallbackReasons[0] ?? 'SICK',
          beneficiaryId: beneficiaryTarget.id,
        }),
      );
    }

    return {
      visitId: capture.visitId,
      household,
      individuals,
      members,
      beneficiary,
      task,
      referrals,
      notes,
    };
  }
}

/**
 * HCM has no age field. A spoken age in years becomes a `dateOfBirth`, wire
 * format `dd/MM/yyyy`.
 *
 * The day and month are invented — a worker says "she's four", not a birthday
 * — so this picks 1 January, which is the convention the campaign data already
 * uses and is at least obviously a placeholder rather than a false precision.
 *
 * Careful: `age` inside a project's `doseCriteria` conditions is in MONTHS,
 * not years. This function is years-in, because that is what a worker speaks.
 */
export function dateOfBirthFromAge(ageYears: number): string {
  const year = new Date().getUTCFullYear() - Math.max(Math.floor(ageYears), 0);
  return `01/01/${year}`;
}
