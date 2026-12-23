/**
 * The fixed-data HCM client.
 *
 * No network, no credentials, no sandbox. Every call returns a plausible
 * record immediately so that `brain/`, `duplicate/` and the phone app can be
 * built and demonstrated against a stable surface.
 *
 * Two deliberate choices:
 *
 * - **The data is obviously fake.** Ids are `fixture-…`, not UUIDs, so a
 *   fixture record can never be mistaken for a sandbox one in a log or a
 *   report.
 * - **Nothing here validates.** This is a stand-in, not a simulator; it will
 *   happily accept a payload the real HCM would reject. `live.ts` is where
 *   HCM's rules are honoured, and `test:hcm` is what proves they are.
 *
 * The one piece of real behaviour is `searchHouseholdsNear`, which measures
 * actual distances against a fixed household so the duplicate check's
 * boundary behaviour can be exercised without the sandbox.
 *
 * `writeVisit` and `writeSkip` are NOT reimplemented here. Both clients run
 * the same plan from `write.ts`, so "one child dosed, a sibling referred"
 * produces the same records whichever client answers — the fixture differs
 * only in the project id, the variant ids and the fact that nothing leaves
 * the process.
 */

import type { SkipRecord, VisitCapture, VisitResult } from '../../contracts';
import type {
  BeneficiaryInput,
  BeneficiaryRecord,
  ExistingHousehold,
  HcmClient,
  HcmToken,
  HouseholdInput,
  HouseholdRecord,
  IndividualInput,
  IndividualRecord,
  MemberInput,
  MemberRecord,
  NearbyHousehold,
  ReferralInput,
  ReferralRecord,
  SkipReceipt,
  TaskInput,
  TaskRecord,
  VisitLookup,
  VisitReceipt,
} from './client';
import { checklistFields, loadChecklistPlan } from './checklist';
import { distanceMetres } from './geo';
import {
  DEFAULT_MAX_INDIVIDUALS,
  visitRefs,
  writeSkip as planSkip,
  writeVisit as planVisit,
  type WriteContext,
} from './write';
import { currentTenantId } from '../../config';
import { tenantBoundaryCode } from './boundary';

/**
 * The one household the fixture knows about, and the point `searchHouseholdsNear`
 * measures from. Somewhere in nobody's campaign area on purpose.
 */
export const FIXTURE_HOUSEHOLD = {
  id: 'fixture-household-0001',
  clientReferenceId: 'dastak-fixture-0001-hh',
  memberCount: 4,
  lat: -13.234567,
  lng: 34.567891,
  // The tenant's own, so the duplicate check finds it as it would on the sandbox.
  get boundaryCode(): string | undefined {
    return tenantBoundaryCode();
  },
} as const;

export class FixtureHcmClient implements HcmClient {
  readonly kind = 'fixture' as const;

  private seq = 0;

  private nextId(prefix: string): string {
    this.seq += 1;
    return `fixture-${prefix}-${String(this.seq).padStart(4, '0')}`;
  }

  async getToken(): Promise<HcmToken> {
    return {
      accessToken: 'fixture-token',
      userInfo: {
        id: 1,
        uuid: 'fixture-user-uuid',
        userName: 'fixture',
        name: 'Fixture Field Worker',
        type: 'EMPLOYEE',
        tenantId: currentTenantId(),
        roles: [{ id: 1, name: 'Distributor', code: 'DISTRIBUTOR', tenantId: currentTenantId() }],
      },
      // Far enough out that nothing ever tries to refresh it.
      expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000,
    };
  }

  async createHousehold(input: HouseholdInput): Promise<HouseholdRecord> {
    return {
      id: this.nextId('household'),
      clientReferenceId: input.clientReferenceId,
      memberCount: input.memberCount,
      lat: input.lat,
      lng: input.lng,
      ...(input.boundaryCode ? { boundaryCode: input.boundaryCode } : {}),
    };
  }

  async createIndividual(input: IndividualInput): Promise<IndividualRecord> {
    const id = this.nextId('individual');
    return {
      id,
      // In HCM these are two different values; the fixture keeps them distinct
      // so code that confuses them fails here rather than at a door.
      individualId: `IND-${id}`,
      clientReferenceId: input.clientReferenceId,
      name: input.name,
    };
  }

  async addMember(input: MemberInput): Promise<MemberRecord> {
    return {
      id: this.nextId('member'),
      clientReferenceId: input.clientReferenceId,
      ...(input.householdId ? { householdId: input.householdId } : {}),
      ...(input.individualId ? { individualId: input.individualId } : {}),
      isHeadOfHousehold: input.isHeadOfHousehold,
    };
  }

  async createBeneficiary(input: BeneficiaryInput): Promise<BeneficiaryRecord> {
    return {
      id: this.nextId('beneficiary'),
      clientReferenceId: input.clientReferenceId,
      projectId: input.projectId,
    };
  }

  async createTask(input: TaskInput): Promise<TaskRecord> {
    return {
      id: this.nextId('task'),
      clientReferenceId: input.clientReferenceId,
      status: input.status,
      ...(input.projectBeneficiaryId ? { projectBeneficiaryId: input.projectBeneficiaryId } : {}),
    };
  }

  async createReferral(input: ReferralInput): Promise<ReferralRecord> {
    return {
      id: this.nextId('referral'),
      clientReferenceId: input.clientReferenceId,
      symptom: input.symptom,
    };
  }

  /** The fixed household, with nobody recorded in it. Tests stub the members. */
  async readHousehold(householdId: string): Promise<ExistingHousehold | null> {
    return householdId === FIXTURE_HOUSEHOLD.id
      ? { household: { ...FIXTURE_HOUSEHOLD }, members: [] }
      : null;
  }

  /**
   * Real distance arithmetic against one fixed household. A probe at the
   * fixture's own coordinates matches; one 100 m away does not.
   */
  async searchHouseholdsNear(
    lat: number,
    lng: number,
    radiusM: number,
    boundaryCode?: string,
  ): Promise<NearbyHousehold[]> {
    // The fixture has one household in one boundary, so a scope that is not
    // its own excludes it — enough for callers to exercise both paths.
    if (boundaryCode && boundaryCode !== FIXTURE_HOUSEHOLD.boundaryCode) return [];
    const distanceM = distanceMetres(
      lat,
      lng,
      FIXTURE_HOUSEHOLD.lat,
      FIXTURE_HOUSEHOLD.lng,
    );
    // HCM's own comparison is a strict `<`, so a household at exactly the
    // radius is excluded. Match that here too.
    if (distanceM >= radiusM) return [];
    return [{ ...FIXTURE_HOUSEHOLD, distanceM }];
  }

  /**
   * The fixture's project and product variants.
   *
   * Obviously fake on purpose — `fixture-project-0001` can never be mistaken
   * for a sandbox project id in a log or a report — but it goes through the
   * same `write.ts` plan the live client does, so a household with one child
   * dosed and a sibling referred produces the same shape either way.
   */
  private writeContext(): WriteContext {
    const boundaryCode = tenantBoundaryCode();
    return {
      projectId: 'fixture-project-0001',
      ...(boundaryCode ? { boundaryCode } : {}),
      // The product NAME stands in for the variant id. A caller that mixes
      // the two up therefore fails here rather than three calls into HCM.
      productVariantId: (productName: string): string => `fixture-variant-${productName}`,
      checklist: (result, index, dosed) => checklistFields(loadChecklistPlan(), result, index, dosed),
    };
  }

  async writeVisit(capture: VisitCapture, result: VisitResult): Promise<VisitReceipt> {
    const receipt = await planVisit(this, this.writeContext(), capture, result);
    receipt.notes.push('fixture client: nothing was written to HCM');
    return receipt;
  }

  async writeSkip(skip: SkipRecord): Promise<SkipReceipt> {
    const receipt = await planSkip(this, this.writeContext(), skip);
    receipt.notes.push('fixture client: nothing was written to HCM');
    return receipt;
  }

  /**
   * The fixture keeps no store, so a lookup finds the one fixed household and
   * nothing else. Enough to let a caller exercise the "find it again" path
   * without the sandbox; not enough to prove anything about HCM, which is
   * what `test:hcm` is for.
   */
  async findVisit(
    visitId: string,
    maxIndividuals: number = DEFAULT_MAX_INDIVIDUALS,
  ): Promise<VisitLookup> {
    const refs = visitRefs(visitId, maxIndividuals);
    return {
      household:
        refs.household === FIXTURE_HOUSEHOLD.clientReferenceId
          ? { ...FIXTURE_HOUSEHOLD }
          : null,
      individuals: [],
      members: [],
      beneficiaries: [],
      tasks: [],
      referrals: [],
    };
  }
}
