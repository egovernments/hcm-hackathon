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
 */

import type { VisitCapture, VisitResult } from '../../contracts';
import type {
  BeneficiaryInput,
  BeneficiaryRecord,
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
  TaskInput,
  TaskRecord,
  VisitReceipt,
} from './client';
import { clientRef, REF_SUFFIX } from './refs';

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
  boundaryCode: 'FIXTURE_BOUNDARY',
} as const;

/** Metres between two points. Spherical law of cosines, as HCM itself uses. */
export function distanceMetres(
  aLat: number,
  aLng: number,
  bLat: number,
  bLng: number,
): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const cos =
    Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.cos(rad(bLng) - rad(aLng)) +
    Math.sin(rad(aLat)) * Math.sin(rad(bLat));
  // HCM clamps the same way before acos; floating point can push this past 1.
  return 6371400 * Math.acos(Math.min(Math.max(cos, -1), 1));
}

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
        tenantId: process.env.TENANT ?? 'kb',
        roles: [{ id: 1, name: 'Distributor', code: 'DISTRIBUTOR', tenantId: 'kb' }],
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

  /**
   * Real distance arithmetic against one fixed household. A probe at the
   * fixture's own coordinates matches; one 100 m away does not.
   */
  async searchHouseholdsNear(
    lat: number,
    lng: number,
    radiusM: number,
  ): Promise<NearbyHousehold[]> {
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
   * The same ordering the live client uses, so a caller written against the
   * fixture does not have to change when it is pointed at the sandbox.
   */
  async writeVisit(capture: VisitCapture, result: VisitResult): Promise<VisitReceipt> {
    const notes: string[] = [];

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
      members.push(
        await this.addMember({
          clientReferenceId: clientRef(capture.visitId, REF_SUFFIX.member(index)),
          householdClientReferenceId: household.clientReferenceId,
          householdId: household.id,
          individualClientReferenceId: individuals[index]!.clientReferenceId,
          individualId: individuals[index]!.id,
          isHeadOfHousehold: person.isHead,
        }),
      );
    }

    const beneficiary = await this.createBeneficiary({
      clientReferenceId: clientRef(capture.visitId, REF_SUFFIX.beneficiary),
      projectId: 'fixture-project-0001',
      beneficiaryClientReferenceId: household.clientReferenceId,
      beneficiaryId: household.id,
      dateOfRegistration: Date.parse(capture.endedAt) || Date.now(),
    });

    let task: TaskRecord | null = null;
    if (result.hcmOutcome === 'referred') {
      // Referring writes no task at all. `BENEFICIARY_REFERRED` exists in the
      // enum but nothing in HCM or the reference app ever writes it.
      notes.push('referred: no task written, only an HFReferral');
    } else {
      task = await this.createTask({
        clientReferenceId: clientRef(capture.visitId, REF_SUFFIX.task),
        projectId: beneficiary.projectId,
        projectBeneficiaryClientReferenceId: beneficiary.clientReferenceId,
        projectBeneficiaryId: beneficiary.id,
        status: result.hcmOutcome === 'delivered' ? 'ADMINISTRATION_SUCCESS' : 'CLOSED_HOUSEHOLD',
        actualStartDate: Date.parse(capture.startedAt) || Date.now(),
        actualEndDate: Date.parse(capture.endedAt) || Date.now(),
        resources:
          result.hcmOutcome === 'delivered'
            ? result.delivery.map((line) => ({
                productVariantId: line.productVariantId,
                quantity: line.counted,
                isDelivered: line.counted > 0,
                ...(line.reason ? { deliveryComment: line.reason } : {}),
              }))
            : [],
        lat: result.household.lat,
        lng: result.household.lng,
        additionalFields: { scenario: result.scenario.id },
      });
    }

    const referrals: ReferralRecord[] = [];
    if (result.hcmOutcome === 'referred') {
      referrals.push(
        await this.createReferral({
          clientReferenceId: clientRef(capture.visitId, REF_SUFFIX.referral(0)),
          symptom: 'FEVER',
          ...(individuals[0] ? { beneficiaryId: individuals[0].id } : {}),
        }),
      );
    }

    notes.push('fixture client: nothing was written to HCM');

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
