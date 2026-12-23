/**
 * `writeVisit` and `writeSkip` — one door turned into HCM records.
 *
 * Written once here and executed by **both** clients, live and fixture, so
 * the shape of what a visit becomes cannot drift between them. The clients
 * supply only the primitive creates and the three things that genuinely
 * differ: which project, which product variant id, and whether a
 * `DUPLICATE_ENTITY` is reachable at all (it is not, on the fixture).
 *
 * The one idea everything here rests on: **the SMC campaign's
 * `beneficiaryType` is `INDIVIDUAL`.** The beneficiary is a child, not a
 * household, so a household with one child dosed and a sibling referred is
 * not an awkward case to be reconciled — it is two independent per-child
 * records under one household, which is exactly what the model wants.
 */

import type {
  DeliveryLine,
  ReferralReason,
  SkipRecord,
  VisitCapture,
  VisitResult,
} from '../../contracts';
import type {
  BeneficiaryRecord,
  ChildReceipt,
  ExistingHousehold,
  ExistingMember,
  HcmTaskStatus,
  HouseholdRecord,
  IndividualRecord,
  MemberRecord,
  ReferralRecord,
  SkipReceipt,
  TaskRecord,
  TaskResourceInput,
  VisitLookup,
  VisitReceipt,
} from './client';
import { HcmError } from './client';
import { clientRef, REF_SUFFIX } from './refs';

// ---------------------------------------------------------------------------
// What a client has to provide
// ---------------------------------------------------------------------------

/** The primitive creates. Both `LiveHcmClient` and `FixtureHcmClient` satisfy it. */
export interface HcmWriter {
  readHousehold(householdId: string): Promise<ExistingHousehold | null>;
  createHousehold(
    input: Parameters<import('./client').HcmClient['createHousehold']>[0],
  ): Promise<HouseholdRecord>;
  createIndividual(
    input: Parameters<import('./client').HcmClient['createIndividual']>[0],
  ): Promise<IndividualRecord>;
  addMember(
    input: Parameters<import('./client').HcmClient['addMember']>[0],
  ): Promise<MemberRecord>;
  createBeneficiary(
    input: Parameters<import('./client').HcmClient['createBeneficiary']>[0],
  ): Promise<BeneficiaryRecord>;
  createTask(input: Parameters<import('./client').HcmClient['createTask']>[0]): Promise<TaskRecord>;
  createReferral(
    input: Parameters<import('./client').HcmClient['createReferral']>[0],
  ): Promise<ReferralRecord>;
  /** What HCM already holds for a visit id, so a resend can skip it. */
  findVisit(visitId: string, maxIndividuals?: number): Promise<VisitLookup>;
}

export interface WriteContext {
  /** The campaign project every beneficiary, task and referral hangs off. */
  projectId: string;
  /** Used when the visit or skip names no boundary, which the brain never does. */
  boundaryCode?: string;
  /** `"SPAQ 1"` → `"PVAR-2024-09-23-000001"`. */
  productVariantId(productName: string): string;
  /**
   * The campaign checklist answers for one child's task, by question code
   * (`server/hcm/checklist.ts`). Absent: no checklist answers are written.
   */
  checklist?(result: VisitResult, individualIndex: number, dosed: boolean): Record<string, string>;
}

// ---------------------------------------------------------------------------
// Delivery status → what HCM records
// ---------------------------------------------------------------------------

/**
 * One per-child outcome, as HCM files it.
 *
 * `delivered`, `refused` and `absent` are all project tasks and differ only
 * in status and resources. `referred` is not a task at all — HCM has no
 * "referred" delivery, it has an `HFReferral` — and `not_due` is deliberately
 * nothing: a child outside 3–59 months is registered as a household member
 * and owes no dose, which is correct practice rather than a missing record.
 *
 * The three `null`-status values are in the sandbox's own no-resource list,
 * which it named in an error message during the M1 pass:
 * `… BENEFICIARY_REFUSED OR CLOSED_HOUSEHOLD … BENEFICIARY_ABSENT …`. Status
 * and resources are coupled in BOTH directions, so a refusal carrying a
 * resource is as hard a rejection as a delivery carrying none.
 */
export const TASK_STATUS_BY_LINE: Record<DeliveryLine['status'], HcmTaskStatus | null> = {
  delivered: 'ADMINISTRATION_SUCCESS',
  // "Unable to Deliver: refused" on the campaign's outcome screen.
  refused: 'BENEFICIARY_REFUSED',
  // "Unable to Deliver: absent". NOT `BENEFICIARY_ABSENT`: the sandbox names
  // that status in its no-resource list but its task model cannot read it, so
  // it arrives as null and the task is refused ("status must not be null").
  // Found live on 23 Dec 2026 (`npm run test:hcm`, check e. (6)).
  // `NOT_ADMINISTERED` is the readable status that says a dose was not given
  // without saying the family refused; the task's `outcome` field says absent.
  absent: 'NOT_ADMINISTERED',
  // Referral, not a task.
  referred: null,
  // Registered only.
  not_due: null,
};

/**
 * Dastak's referral reason → HCM's `symptom`.
 *
 * `HFReferral.symptom` is an unvalidated free-text String (probed live: an
 * invented `"child_vomiting"` was accepted), but tenant `kb`'s
 * `HCM.REFERRAL_REASONS` master holds four real codes — `SICK`, `FEVER`,
 * `DRUG_SE_CC` ("Drug Side Effect from the current cycle"), `DRUG_SE_PC`
 * (…previous cycle) — and a dashboard that groups referrals groups them by
 * those. Sending the code is therefore worth more than sending our own word,
 * even though HCM would take either.
 *
 * **It is lossy, and deliberately so.** Vomiting and an allergic reaction are
 * both a current-cycle drug side effect as far as this master is concerned.
 * The exact reason survives in Dastak's own record (`server/db`), which is
 * where the campaign config says it has to live anyway.
 *
 * This map belongs in `config/tenants/kb.json` next to `referral`. It is here
 * because this pass was scoped to changing only the project and product
 * variant ids in that file.
 */
const HCM_SYMPTOM_BY_REASON: Record<ReferralReason, string> = {
  child_sick: 'SICK',
  child_vomiting: 'DRUG_SE_CC',
  allergic_reaction: 'DRUG_SE_CC',
};

/** The fallback when the brain referred a child without naming a reason. */
const DEFAULT_SYMPTOM = 'SICK';

export function symptomForReason(reason: ReferralReason | undefined): string {
  return reason ? HCM_SYMPTOM_BY_REASON[reason] : DEFAULT_SYMPTOM;
}

// ---------------------------------------------------------------------------
// Resends
// ---------------------------------------------------------------------------

/**
 * True when HCM's answer means "this record is already here".
 *
 * A resend is the normal case, not an error: the phone is on a field network,
 * writes take 20–30 s against a cold service, and a write we gave up on still
 * lands. Every `clientReferenceId` is derived from the visit id, so the
 * second attempt walks into `DUPLICATE_ENTITY` at each step — which is the
 * duplicate protection working, and must read as success.
 */
export function isDuplicate(err: unknown): boolean {
  return err instanceof HcmError && err.code === 'DUPLICATE_ENTITY';
}

/**
 * True when HCM failed in a way that is about the sandbox rather than about
 * the request.
 *
 * Three of them were seen on this sandbox during a single test run:
 *
 * - a write that **timed out** at 60 s — and the M1 pass established that
 *   such a write still lands, so the retry usually meets its own record;
 * - `Failed to obtain JDBC Connection` — the service's connection pool,
 *   returned as a 400 even though nothing is wrong with the payload;
 * - any 5xx.
 *
 * And one that reads like a validation error but is about timing:
 * `HOUSEHOLD_DOES_NOT_HAVE_A_HEAD`. A member is refused until its household's
 * head member is stored, and a head can be stored a moment after its own
 * create has answered (#300). On the retry the head is there, or the error
 * was real and the retry fails the same way.
 *
 * Any other validation error is NOT in this list. Re-sending a payload HCM has
 * already rejected on its merits only wastes the worker's time.
 */
function isTransient(err: unknown): boolean {
  if (!(err instanceof HcmError)) return false;
  if (err.httpStatus !== undefined && err.httpStatus >= 500) return true;
  // The head's create has answered but HCM has not stored it yet (#300).
  if (err.code === 'HOUSEHOLD_DOES_NOT_HAVE_A_HEAD') return true;
  return (
    err.message.includes('timed out') ||
    err.message.includes('Failed to obtain JDBC Connection') ||
    err.message.includes('ECONNREFUSED') ||
    err.message.includes('Connection refused')
  );
}

/** One retry, after a pause long enough for a pool to recover. */
const RETRY_DELAY_MS = 2000;

/**
 * Run a create, and on `DUPLICATE_ENTITY` return `onDuplicate` instead.
 *
 * The returned record carries an empty `id`: HCM's duplicate rejection names
 * no id, and inventing one would be worse than admitting we do not have it.
 * `findVisit` is how a caller that needs the ids gets them.
 *
 * A transient failure is retried **once**. This is safe only because every
 * `clientReferenceId` here is derived from the visit id: if the first attempt
 * landed after we gave up on it — which is exactly what a 60 s timeout against
 * this sandbox means — the retry walks into `DUPLICATE_ENTITY` and is counted
 * as the success it is. Without the deterministic id this would be the one
 * thing you must never do.
 */
async function createOrAccept<T>(create: () => Promise<T>, onDuplicate: T): Promise<[T, boolean]> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return [await create(), false];
    } catch (err) {
      if (isDuplicate(err)) return [onDuplicate, true];
      if (attempt === 0 && isTransient(err)) {
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
        continue;
      }
      throw err;
    }
  }
  // Unreachable: the loop either returns or throws on its last pass.
  throw new HcmError('create: exhausted retries', 'create');
}

/**
 * What HCM already holds for one visit, looked up by `clientReferenceId`.
 *
 * **Why this exists, when `DUPLICATE_ENTITY` already means "already there":**
 * the household service does not say `DUPLICATE_ENTITY`. A second create of a
 * household that exists answers `HTTP 400 An unhandled exception occurred on
 * the server`, which is not a duplicate and not transient, so a resend that
 * relied on the create to say "already there" stopped dead at its second step.
 * Looking first is the only way to know.
 *
 * Both lookups are fail-soft. A failed lookup is treated as "nothing found",
 * which is exactly how a visit was filed before this existed.
 */
type LookupKind = keyof VisitLookup;
type LookupRecord<K extends LookupKind> = K extends 'household'
  ? HouseholdRecord
  : VisitLookup[K] extends Array<infer R>
    ? R
    : never;

export class SavedRecords {
  private constructor(
    private readonly writer: HcmWriter,
    private readonly visitId: string,
    private readonly max: number,
    private lookup: VisitLookup | null,
  ) {}

  /** Look once, before the first create. */
  static async load(writer: HcmWriter, visitId: string, max: number): Promise<SavedRecords> {
    const saved = new SavedRecords(writer, visitId, Math.max(max, 1), null);
    await saved.refresh();
    return saved;
  }

  /** True when the first lookup failed and every step will be created blind. */
  get unknown(): boolean {
    return this.lookup === null;
  }

  find<K extends LookupKind>(kind: K, ref: string): LookupRecord<K> | undefined {
    const value = this.lookup?.[kind];
    if (!value) return undefined;
    const list = (Array.isArray(value) ? value : [value]) as Array<LookupRecord<K>>;
    return list.find((record) => record.clientReferenceId === ref && Boolean(record.id));
  }

  /** Look again, after a create failed: a write we gave up on may have landed since. */
  async refind<K extends LookupKind>(kind: K, ref: string): Promise<LookupRecord<K> | undefined> {
    await this.refresh();
    return this.find(kind, ref);
  }

  private async refresh(): Promise<void> {
    try {
      this.lookup = await this.writer.findVisit(this.visitId, this.max);
    } catch {
      // Keep whatever an earlier lookup found; the create decides the rest.
    }
  }
}

/**
 * One step of a resumable write: use the record if HCM has it, create it if
 * not, and if the create fails, look once more before giving up.
 *
 * Returns the record and whether it was already there.
 */
async function saveStep<K extends LookupKind>(
  saved: SavedRecords,
  kind: K,
  ref: string,
  create: () => Promise<LookupRecord<K>>,
  onDuplicate: LookupRecord<K>,
): Promise<[LookupRecord<K>, boolean]> {
  const found = saved.find(kind, ref);
  if (found) return [found, true];
  try {
    return await createOrAccept(create, onDuplicate);
  } catch (err) {
    const landed = await saved.refind(kind, ref);
    if (landed) return [landed, true];
    throw err;
  }
}

// ---------------------------------------------------------------------------
// writeVisit
// ---------------------------------------------------------------------------

/**
 * Start every step at once and wait for all of them to finish, then return
 * their results in the order given, or throw the first failure in that order.
 *
 * It waits for the stragglers even when one has failed, rather than throwing
 * at the first: a create still in flight lands anyway, and the resend that
 * follows must find it by `clientReferenceId` instead of racing it.
 */
async function allOrFirstError<T>(steps: Array<() => Promise<T>>): Promise<T[]> {
  const settled = await Promise.allSettled(steps.map((step) => step()));
  const failed = settled.find((outcome) => outcome.status === 'rejected');
  if (failed) throw failed.reason;
  return settled.map((outcome) => (outcome as PromiseFulfilledResult<T>).value);
}

/**
 * Pair the people heard on a revisit with those already recorded, by full
 * name and then by a first name that only one of each has.
 */
function matchMembers(
  people: VisitResult['individuals'],
  members: ExistingMember[],
): Map<number, ExistingMember> {
  const full = (name: string) => name.trim().toLowerCase().replace(/\s+/g, ' ');
  const first = (name: string) => full(name).split(' ')[0] ?? '';
  const matched = new Map<number, ExistingMember>();
  const used = new Set<ExistingMember>();
  const pair = (index: number, member: ExistingMember) => {
    matched.set(index, member);
    used.add(member);
  };

  people.forEach((person, index) => {
    const member = members.find(
      (m) => !used.has(m) && full(person.name) && full(m.individual.name) === full(person.name),
    );
    if (member) pair(index, member);
  });
  people.forEach((person, index) => {
    const name = first(person.name);
    if (matched.has(index) || !name) return;
    const candidates = members.filter((m) => !used.has(m) && first(m.individual.name) === name);
    const namesakes = people.filter((p, i) => !matched.has(i) && first(p.name) === name);
    if (candidates.length === 1 && namesakes.length === 1) pair(index, candidates[0]!);
  });
  return matched;
}

/**
 * File a whole visit.
 *
 * Three rounds, each sent at once and awaited whole before the next (#300):
 *
 * 1. every individual **and** the household — none of them needs another's id;
 * 2. every member — each needs its individual and the household;
 * 3. every child, side by side, each one in order: beneficiary → task, or
 *    beneficiary → referral.
 *
 * The rounds are not caution, they are required twice over:
 *
 * - the member create resolves its parents by `clientReferenceId`, and with
 *   `household.member.relationship.validation` off a member whose parents
 *   have not landed persists with its links silently unset;
 * - `project.relationship.validation` is ON here, so a task whose project
 *   beneficiary does not yet exist is rejected `NON_EXISTENT_RELATED_ENTITY`.
 *
 * Why at once: a member create takes about 7.6 s on the sandbox, every other
 * create about 60 ms. One after another, three members were 23 of the 24
 * seconds a three-person save took.
 *
 * Every step is still a `saveStep`, so a resend finds what landed by
 * `clientReferenceId` and creates only the rest, whichever step failed first.
 */
export async function writeVisit(
  writer: HcmWriter,
  context: WriteContext,
  capture: VisitCapture,
  visit: VisitResult,
): Promise<VisitReceipt> {
  const boundaryCode = visit.household.boundaryCode || context.boundaryCode || '';
  const result: VisitResult = { ...visit, household: { ...visit.household, boundaryCode } };
  const notes: string[] = [];
  const startedAt = Date.parse(capture.startedAt) || Date.now();
  const endedAt = Date.parse(capture.endedAt) || startedAt;

  // Two reads, neither needing the other: what this door already holds (a
  // revisit adds to it and never registers a second household), and what an
  // earlier send of this visit already saved (a resend creates only the rest).
  const [existing, saved] = await Promise.all([
    capture.householdId ? writer.readHousehold(capture.householdId) : Promise.resolve(null),
    SavedRecords.load(writer, capture.visitId, result.individuals.length),
  ]);
  if (capture.householdId && !existing) {
    throw new HcmError('revisit: the recorded household was not found', 'read household');
  }
  const known = matchMembers(result.individuals, existing?.members ?? []);
  if (saved.unknown) {
    notes.push('could not check what HCM already holds for this visit; every step was sent');
  }
  const hasHead = existing?.members.some((m) => m.isHeadOfHousehold) ?? false;
  if (existing) {
    notes.push(
      `revisit of a recorded household: ${known.size} member(s) already there, ` +
        `${result.individuals.length - known.size} added; member count not changed`,
    );
  }

  // Round 1: the individuals and the household.
  const householdRef = clientRef(capture.visitId, REF_SUFFIX.household);
  const [individuals, [household]] = await Promise.all([
    allOrFirstError(
      result.individuals.map((person, index) => async (): Promise<IndividualRecord> => {
        const member = known.get(index);
        if (member) return member.individual;
        const ref = clientRef(capture.visitId, REF_SUFFIX.individual(index));
        const [record] = await saveStep(
          saved,
          'individuals',
          ref,
          () =>
            writer.createIndividual({
              clientReferenceId: ref,
              name: person.name,
              ...(person.gender ? { gender: person.gender } : {}),
              ...(person.age !== undefined ? { age: person.age } : {}),
            }),
          { id: '', clientReferenceId: ref, name: person.name },
        );
        return record;
      }),
    ),
    existing
      ? Promise.resolve<[HouseholdRecord, boolean]>([existing.household, true])
      : saveStep(
          saved,
          'household',
          householdRef,
          () =>
            writer.createHousehold({
              clientReferenceId: householdRef,
              memberCount: result.household.memberCount,
              lat: result.household.lat,
              lng: result.household.lng,
              accuracyM: capture.gps.accuracyM,
              ...(result.household.boundaryCode ? { boundaryCode: result.household.boundaryCode } : {}),
              ...(result.household.landmark ? { landmark: result.household.landmark } : {}),
            }),
          {
            id: '',
            clientReferenceId: householdRef,
            memberCount: result.household.memberCount,
            lat: result.household.lat,
            lng: result.household.lng,
          },
        ),
  ]);

  // Round 2: every member, once both of its parents are there. The head goes
  // first, alone: HCM refuses any other member of a household with no head
  // (`HOUSEHOLD_DOES_NOT_HAVE_A_HEAD`), and the head is only stored when its
  // own create returns. Then everyone else, together.
  const memberSteps = result.individuals.flatMap((person, index) => {
    const individual = individuals[index];
    if (!individual || known.has(index)) return [];
    const isHead = person.isHead && !hasHead;
    const ref = clientRef(capture.visitId, REF_SUFFIX.member(index));
    const step = async (): Promise<MemberRecord> => {
      const [record] = await saveStep(
        saved,
        'members',
        ref,
        () =>
          writer.addMember({
            clientReferenceId: ref,
            householdClientReferenceId: household.clientReferenceId,
            // Only sent when we have it: on a resend the household came back as
            // a duplicate with no id, and an empty string is not a household id.
            ...(household.id ? { householdId: household.id } : {}),
            individualClientReferenceId: individual.clientReferenceId,
            ...(individual.id ? { individualId: individual.id } : {}),
            isHeadOfHousehold: isHead,
          }),
        { id: '', clientReferenceId: ref, isHeadOfHousehold: isHead },
      );
      return record;
    };
    return [{ isHead, step }];
  });
  const heads = await allOrFirstError(memberSteps.filter((m) => m.isHead).map((m) => m.step));
  const others = await allOrFirstError(memberSteps.filter((m) => !m.isHead).map((m) => m.step));
  // Back in `individualIndex` order, as the receipt has always listed them.
  const members = memberSteps.map((m) => (m.isHead ? heads.shift() : others.shift())!);

  // Round 3: every child at once, each one's own records in order. Each keeps
  // its own notes so the receipt reads in `individualIndex` order whichever
  // child finishes first.
  const lines = [...result.delivery].sort((a, b) => a.individualIndex - b.individualIndex);
  const childNotes = lines.map((): string[] => []);
  const children = await allOrFirstError(
    lines.map((line, i) => () =>
      writeChild(
        writer,
        context,
        capture,
        result,
        line,
        individuals,
        childNotes[i]!,
        { startedAt, endedAt },
        saved,
        known.get(line.individualIndex),
      ),
    ),
  );
  notes.push(...childNotes.flat());

  if (!result.delivery.length) {
    notes.push(
      'no children under five at this door: household, individuals and members ' +
        'were registered and no beneficiary or task was written',
    );
  }

  return { visitId: capture.visitId, household, individuals, members, children, notes };
}

/** One child's beneficiary and then its task, or its referral, or neither. */
async function writeChild(
  writer: HcmWriter,
  context: WriteContext,
  capture: VisitCapture,
  result: VisitResult,
  line: DeliveryLine,
  individuals: IndividualRecord[],
  notes: string[],
  when: { startedAt: number; endedAt: number },
  saved: SavedRecords,
  member?: ExistingMember,
): Promise<ChildReceipt> {
  const index = line.individualIndex;
  const child = individuals[index];
  const name = result.individuals[index]?.name ?? `individual ${index}`;

  const base: ChildReceipt = {
    individualIndex: index,
    name,
    status: line.status,
    ...(line.product ? { product: line.packGiven ?? line.product } : {}),
    beneficiary: null,
    task: null,
    referral: null,
    alreadyPresent: false,
  };

  if (!child) {
    notes.push(
      `delivery line ${index} (${line.status}) names an individual the result does not have: skipped`,
    );
    return base;
  }

  // not_due is a real outcome, not an omission: a child outside 3–59 months is
  // registered as a household member and owes no dose this round. Writing a
  // beneficiary for one would put a child into the campaign's denominator who
  // is not eligible for it.
  if (line.status === 'not_due') {
    notes.push(`${name}: not due a dose, registered only (no beneficiary, no task)`);
    return base;
  }

  // One dose per child per round: a delivery already recorded is left as it is.
  if (member?.dosed && line.status !== 'referred') {
    notes.push(`${name}: a delivery is already recorded, so no new task was written`);
    if (!line.referralReason) {
      return { ...base, beneficiary: member.beneficiary, alreadyPresent: true };
    }
    const [referral, referralExisted] = await writeReferral(writer, context, capture, result, line, child, name, notes, saved);
    return { ...base, beneficiary: member.beneficiary, referral, alreadyPresent: referralExisted };
  }

  const beneficiaryRef = clientRef(capture.visitId, REF_SUFFIX.beneficiary(index));
  const [beneficiary, beneficiaryExisted] = member?.beneficiary
    ? [member.beneficiary, true]
    : await saveStep(
    saved,
    'beneficiaries',
    beneficiaryRef,
    () =>
      writer.createBeneficiary({
        clientReferenceId: beneficiaryRef,
        projectId: context.projectId,
        // The CHILD, not the household: beneficiaryType is INDIVIDUAL.
        beneficiaryClientReferenceId: child.clientReferenceId,
        ...(child.id ? { beneficiaryId: child.id } : {}),
        dateOfRegistration: when.endedAt,
      }),
    { id: '', clientReferenceId: beneficiaryRef, projectId: context.projectId },
  );

  if (line.status === 'referred') {
    // Referring writes NO task. `BENEFICIARY_REFERRED` is in the enum but
    // nothing in HCM or the reference app ever writes it, and a task would
    // put a delivery that did not happen into the campaign's numbers.
    const [referral, referralExisted] = await writeReferral(writer, context, capture, result, line, child, name, notes, saved);
    return {
      ...base,
      beneficiary,
      referral,
      alreadyPresent: beneficiaryExisted && referralExisted,
    };
  }

  const status = TASK_STATUS_BY_LINE[line.status];
  if (!status) {
    notes.push(`${name}: delivery status "${line.status}" maps to no task status`);
    return { ...base, beneficiary, alreadyPresent: beneficiaryExisted };
  }

  // One blister per dosed child, derived — never counted aloud and never
  // asked. An "unable to deliver" status must carry NO resources at all.
  const resources: TaskResourceInput[] =
    line.status === 'delivered'
      ? [
          {
            productVariantId: context.productVariantId(line.packGiven ?? line.product),
            quantity: 1,
            isDelivered: true,
          },
        ]
      : [];

  const taskRef = clientRef(capture.visitId, REF_SUFFIX.task(index));
  const [task, taskExisted] = await saveStep(
    saved,
    'tasks',
    taskRef,
    () =>
      writer.createTask({
        clientReferenceId: taskRef,
        projectId: context.projectId,
        projectBeneficiaryClientReferenceId: beneficiary.clientReferenceId,
        ...(beneficiary.id ? { projectBeneficiaryId: beneficiary.id } : {}),
        status,
        actualStartDate: when.startedAt,
        actualEndDate: when.endedAt,
        resources,
        // Always sent, even for a refusal: `Task.address` has no `@NotNull`
        // and the model calls it optional, but the service dereferences it
        // unguarded, so omitting it is a bare NullPointerException.
        lat: result.household.lat,
        lng: result.household.lng,
        ...(result.household.boundaryCode ? { boundaryCode: result.household.boundaryCode } : {}),
        // Everything HCM has no field for. `refusalReason` and
        // `recipientName` are NOT here: they are personal detail the campaign
        // did not configure a place for, and they go to Dastak's own record.
        additionalFields: {
          scenario: result.scenario.id,
          scenarioConfidence: result.scenario.confidence.toFixed(2),
          round: String(capture.round),
          dastakVisitId: capture.visitId,
          childIndex: String(index),
          // Dastak's own word for what happened: tells an absent child from
          // any other task filed as NOT_ADMINISTERED.
          outcome: line.status,
          sopMissed: String(result.sop.filter((check) => check.status === 'missed').length),
          // The eligibility (and, for a dose given, delivery) checklist
          // answers, under the campaign's question codes, where the
          // reference app keeps them. Unknown answers are left out.
          ...context.checklist?.(result, index, line.status === 'delivered'),
        },
      }),
    { id: '', clientReferenceId: taskRef, status },
  );

  // A sick child who was dosed anyway: the delivery stands and the referral is added.
  if (line.status === 'delivered' && line.referralReason) {
    const [referral, referralExisted] = await writeReferral(writer, context, capture, result, line, child, name, notes, saved);
    return {
      ...base,
      beneficiary,
      task,
      referral,
      alreadyPresent: beneficiaryExisted && taskExisted && referralExisted,
    };
  }

  return { ...base, beneficiary, task, alreadyPresent: beneficiaryExisted && taskExisted };
}

/** The eligibility answers for a referral, or nothing when there are none. */
function referralChecklist(
  context: WriteContext,
  result: VisitResult,
  individualIndex: number,
): { additionalFields?: Record<string, string> } {
  const answers = context.checklist?.(result, individualIndex, false) ?? {};
  return Object.keys(answers).length ? { additionalFields: answers } : {};
}

async function writeReferral(
  writer: HcmWriter,
  context: WriteContext,
  capture: VisitCapture,
  result: VisitResult,
  line: DeliveryLine,
  child: IndividualRecord,
  name: string,
  notes: string[],
  saved: SavedRecords,
): Promise<[ReferralRecord, boolean]> {
  const referralRef = clientRef(capture.visitId, REF_SUFFIX.referral(line.individualIndex));
  const symptom = symptomForReason(line.referralReason);
  const written = await saveStep(
    saved,
    'referrals',
    referralRef,
    () =>
      writer.createReferral({
        clientReferenceId: referralRef,
        symptom,
        ...(child.id ? { beneficiaryId: child.id } : { beneficiaryId: child.clientReferenceId }),
        // Called optional by the model; omitting it makes the service NPE
        // on `existingProjects`, so it is always sent.
        projectId: context.projectId,
        // The eligibility answers, in this same request: a referred child has
        // no task to carry them, and the referral is asked before the dose.
        ...referralChecklist(context, result, line.individualIndex),
      }),
    { id: '', clientReferenceId: referralRef, symptom },
  );
  if (line.referralReason && HCM_SYMPTOM_BY_REASON[line.referralReason] !== line.referralReason) {
    notes.push(
      `${name}: referred as "${line.referralReason}", sent to HCM as symptom ${symptom} ` +
        '(the exact reason is in Dastak\'s own record)',
    );
  }
  return written;
}

// ---------------------------------------------------------------------------
// writeSkip
// ---------------------------------------------------------------------------

/**
 * A door the worker could not complete a visit at, filed as a closed
 * household.
 *
 * Five records, in the order the reference app's `closeHouseholdRegistration`
 * transformer writes them (`digit_flow_builder/lib/data/transformer_config.dart`):
 * a household with `memberCount` 2 and the door's GPS, one individual whose
 * `name.givenName` is the head's name, a member flagged head, a project
 * beneficiary, and a `CLOSED_HOUSEHOLD` task with no resources.
 *
 * **`memberCount: 2` is the reference app's own hardcoded value**, not a
 * guess of ours — nobody answered the door, so nobody said how many people
 * live there, and `memberCount` is `@NotNull`. Matching the reference app
 * means a closed household Dastak files is indistinguishable from one the
 * official app filed, which is what makes the campaign's numbers add up.
 *
 * **Nothing about why.** The campaign has no reasons configured on the
 * closed-household outcome and HCM has no comment field on a task, so
 * `reason` and `spokenReason` never leave Dastak.
 */
export const CLOSED_HOUSEHOLD_MEMBER_COUNT = 2;

/** What HCM is told when the worker could not learn a name. */
export const UNKNOWN_HEAD_NAME = 'Unknown';

export async function writeSkip(
  writer: HcmWriter,
  context: WriteContext,
  skip: SkipRecord,
  options: { accuracyM?: number; boundaryCode?: string; at?: number } = {},
): Promise<SkipReceipt> {
  const notes: string[] = [];
  const at = options.at ?? Date.now();
  const boundaryCode = options.boundaryCode ?? context.boundaryCode;
  const headName = skip.headName.trim() || UNKNOWN_HEAD_NAME;
  if (!skip.headName.trim()) {
    notes.push(`no head name was given; HCM's closed household records "${UNKNOWN_HEAD_NAME}"`);
  }
  notes.push(
    `reason "${skip.reason}" was NOT sent to HCM: the campaign configures no ` +
      'closed-household reasons and the task has no comment field',
  );

  const saved = await SavedRecords.load(writer, skip.visitId, 1);

  // The head and the household need nothing from each other: sent together.
  const headRef = clientRef(skip.visitId, REF_SUFFIX.individual(0));
  const householdRef = clientRef(skip.visitId, REF_SUFFIX.household);
  const [[head, headExisted], [household, householdExisted]] = await Promise.all([
    saveStep(
      saved,
      'individuals',
      headRef,
      () => writer.createIndividual({ clientReferenceId: headRef, name: headName }),
      { id: '', clientReferenceId: headRef, name: headName },
    ),
    saveStep(
      saved,
      'household',
      householdRef,
      () =>
        writer.createHousehold({
          clientReferenceId: householdRef,
          memberCount: CLOSED_HOUSEHOLD_MEMBER_COUNT,
          lat: skip.lat,
          lng: skip.lng,
          ...(options.accuracyM !== undefined ? { accuracyM: options.accuracyM } : {}),
          ...(boundaryCode ? { boundaryCode } : {}),
        }),
      {
        id: '',
        clientReferenceId: householdRef,
        memberCount: CLOSED_HOUSEHOLD_MEMBER_COUNT,
        lat: skip.lat,
        lng: skip.lng,
      },
    ),
  ]);

  const memberRef = clientRef(skip.visitId, REF_SUFFIX.member(0));
  const [member, memberExisted] = await saveStep(
    saved,
    'members',
    memberRef,
    () =>
      writer.addMember({
        clientReferenceId: memberRef,
        householdClientReferenceId: household.clientReferenceId,
        ...(household.id ? { householdId: household.id } : {}),
        individualClientReferenceId: head.clientReferenceId,
        ...(head.id ? { individualId: head.id } : {}),
        // The first member of a new household MUST be the head.
        isHeadOfHousehold: true,
      }),
    { id: '', clientReferenceId: memberRef, isHeadOfHousehold: true },
  );

  const beneficiaryRef = clientRef(skip.visitId, REF_SUFFIX.beneficiary(0));
  const [beneficiary, beneficiaryExisted] = await saveStep(
    saved,
    'beneficiaries',
    beneficiaryRef,
    () =>
      writer.createBeneficiary({
        clientReferenceId: beneficiaryRef,
        projectId: context.projectId,
        // INDIVIDUAL beneficiaryType, so this is the head, as in the
        // reference app's `__switch:` on beneficiaryType.
        beneficiaryClientReferenceId: head.clientReferenceId,
        ...(head.id ? { beneficiaryId: head.id } : {}),
        dateOfRegistration: at,
      }),
    { id: '', clientReferenceId: beneficiaryRef, projectId: context.projectId },
  );

  const taskRef = clientRef(skip.visitId, REF_SUFFIX.task(0));
  const [task, taskExisted] = await saveStep(
    saved,
    'tasks',
    taskRef,
    () =>
      writer.createTask({
        clientReferenceId: taskRef,
        projectId: context.projectId,
        projectBeneficiaryClientReferenceId: beneficiary.clientReferenceId,
        ...(beneficiary.id ? { projectBeneficiaryId: beneficiary.id } : {}),
        status: 'CLOSED_HOUSEHOLD',
        actualStartDate: at,
        actualEndDate: at,
        // CLOSED_HOUSEHOLD is in the no-resource list.
        resources: [],
        lat: skip.lat,
        lng: skip.lng,
        ...(boundaryCode ? { boundaryCode } : {}),
        additionalFields: { dastakVisitId: skip.visitId, source: 'dastak-skip' },
      }),
    { id: '', clientReferenceId: taskRef, status: 'CLOSED_HOUSEHOLD' as HcmTaskStatus },
  );

  return {
    visitId: skip.visitId,
    household,
    head,
    member,
    beneficiary,
    task,
    alreadyPresent:
      headExisted && householdExisted && memberExisted && beneficiaryExisted && taskExisted,
    notes,
  };
}

// ---------------------------------------------------------------------------
// Reference ids a lookup has to ask for
// ---------------------------------------------------------------------------

/** How many per-child references `findVisit` asks for when not told otherwise. */
export const DEFAULT_MAX_INDIVIDUALS = 12;

/** Every `clientReferenceId` a visit of up to `max` individuals could hold. */
export function visitRefs(
  visitId: string,
  max: number = DEFAULT_MAX_INDIVIDUALS,
): {
  household: string;
  individuals: string[];
  members: string[];
  beneficiaries: string[];
  tasks: string[];
  referrals: string[];
} {
  const indices = Array.from({ length: max }, (_, index) => index);
  return {
    household: clientRef(visitId, REF_SUFFIX.household),
    individuals: indices.map((index) => clientRef(visitId, REF_SUFFIX.individual(index))),
    members: indices.map((index) => clientRef(visitId, REF_SUFFIX.member(index))),
    beneficiaries: indices.map((index) => clientRef(visitId, REF_SUFFIX.beneficiary(index))),
    tasks: indices.map((index) => clientRef(visitId, REF_SUFFIX.task(index))),
    referrals: indices.map((index) => clientRef(visitId, REF_SUFFIX.referral(index))),
  };
}
