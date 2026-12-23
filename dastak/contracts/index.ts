/**
 * Dastak wire contracts — the single source of truth shared by the server and
 * the phone web app.
 *
 * These describe what moves between the phone, the server and Claude. They are
 * deliberately NOT the HCM models: HCM's shapes are wider and carry fields a
 * field worker never speaks (ids, audit details, row versions). The server's
 * `hcm/` layer maps these onto HCM requests.
 *
 * Where a field has an obvious HCM counterpart it is named for it and the
 * mapping is noted in the comment. See specs/SUMMARY.md for the full mapping
 * with citations.
 *
 * Nothing here is implemented yet — this is the contract the implementation
 * will be written against.
 */

// ---------------------------------------------------------------------------
// Capture — what the phone sends up
// ---------------------------------------------------------------------------

/** A GPS reading from the phone. `accuracyM` is the browser's reported accuracy radius. */
export interface Gps {
  /** Decimal degrees. HCM: household `address.latitude`. */
  lat: number;
  /** Decimal degrees. HCM: household `address.longitude`. */
  lng: number;
  /** Accuracy radius in metres. HCM: household `address.locationAccuracy`. */
  accuracyM: number;
}

/**
 * One door, start to finish. Produced by the phone, consumed by the server's
 * `brain/`. Frames are base64 JPEG payloads WITHOUT a data: URL prefix.
 */
export interface VisitCapture {
  /**
   * Client-generated id for this visit, and the seed for every HCM
   * `clientReferenceId` it produces. Those are capped at 64 characters
   * (`EgovOfflineModel`), so a bare UUID plus a short suffix is the budget.
   */
  visitId: string;
  /** The logged-in field worker. HCM: user uuid, used as task `createdBy` / referrer. */
  workerId: string;
  /** ISO 8601. */
  startedAt: string;
  /** ISO 8601. */
  endedAt: string;
  gps: Gps;
  /** The frame grabbed at the door, used for the duplicate check. Base64 JPEG. */
  doorwayFrame: string;
  /** Every other still grabbed during the visit, oldest first. Base64 JPEG. */
  frames: string[];
  /** Full speech-recognition transcript of the visit. */
  transcript: string;
  /** Campaign round / cycle number this visit belongs to. HCM: project cycle. */
  round: number;
  /** Set on a revisit: the recorded household this visit adds to. HCM: household `id`. */
  householdId?: string;
}

// ---------------------------------------------------------------------------
// Duplicate check — "have we already served this door?"
// ---------------------------------------------------------------------------

export interface DuplicateCheckRequest {
  lat: number;
  lng: number;
  accuracyM: number;
  /** Optional: lets the brain compare doorways when GPS alone is ambiguous. */
  doorwayFrame?: string;
}

export interface DuplicateMatch {
  /** HCM household id (or clientReferenceId when the id is not known locally). */
  householdId: string;
  /**
   * ISO 8601 date of the earlier delivery.
   * HCM: task `actualStartDate` (epoch ms). There is no `actualDeliveryDate`
   * field — the task date fields are plannedStart/End and actualStart/End.
   */
  servedOn: string;
  delivered: DeliveredItem[];
}

export interface DeliveredItem {
  /** Human name of the product, for reading aloud. */
  product: string;
  qty: number;
}

export interface DuplicateCheckResponse {
  status: 'clear' | 'possible_match';
  match?: DuplicateMatch;
  /** Exactly what the earphone should say. Short enough to hear at a door. */
  spoken: string;
}

// ---------------------------------------------------------------------------
// Visit result — what the brain makes of a capture
// ---------------------------------------------------------------------------

/** Everything the brain could pin down about the household itself. */
export interface VisitHousehold {
  /** Name of the head of household, as spoken. HCM: the head individual's name. */
  headName: string;
  /** HCM: household `memberCount` (`@NotNull`, so this is always required). */
  memberCount: number;
  /** HCM: household `address.landmark`. */
  landmark: string;
  /**
   * Administrative boundary this door sits in.
   * HCM: household `address.locality.code` — the only part of the Boundary
   * object that is persisted. Named `boundaryCode` to match the key household
   * `_search` uses for the same value.
   */
  boundaryCode: string;
  lat: number;
  lng: number;
}

/** One person heard about at the door. HCM: an Individual (+ a HouseholdMember link). */
export interface VisitIndividual {
  /** HCM: individual `name.givenName`. */
  name: string;
  /**
   * HCM: household member `isHeadOfHousehold`. Exactly one member per
   * household must be head, and the first member created for a new household
   * must be one, or HCM rejects the whole request.
   */
  isHead: boolean;
  /** HCM has no age field — this is converted to `dateOfBirth` on the way out. */
  age?: number;
  /** HCM: individual `gender`, which is a case-sensitive enum. */
  gender?: string;
  /**
   * Relationship to the head, as spoken — free text.
   * NOT the same as HCM's `memberRelationships`, whose `relationshipType` is
   * validated against an MDMS master we do not yet have the codes for.
   */
  relationship?: string;
}

/** Which SOP the brain thinks this door was. Ids come from the tenant config. */
export interface VisitScenario {
  /** Matches a `sopScenarios[].id` in the tenant config. */
  id: string;
  /** 0..1. Low confidence should make the readback ask rather than assert. */
  confidence: number;
}

/** One line of the scenario's SOP, and whether the worker actually did it. */
export interface SopCheck {
  /** The SOP line, copied from the tenant config. */
  item: string;
  /** `action` = something to do, `message` = something to say. */
  kind: 'action' | 'message';
  status: 'covered' | 'partial' | 'missed';
}

/**
 * Why a dose was held and the child referred. Exactly the referral reasons
 * configured in HCM for the SMC campaign (see specs/smc-campaign-config.md).
 */
export type ReferralReason = 'child_sick' | 'child_vomiting' | 'allergic_reaction';

/**
 * One line per child under 5: what happened to that child's dose.
 *
 * HCM holds the delivery (SPAQ 1 / SPAQ 2) and the outcome screens (Delivery
 * Successful, Unable to Deliver: refused / absent, Referral with its reason).
 * HCM has NO comment fields for the SMC campaign, so `refusalReason` and
 * `recipientName` live only in Dastak's own record, which must survive a
 * redeploy. There is no redose record either: vomiting within 30 minutes is
 * an SOP message, never a delivery line.
 */
export interface DeliveryLine {
  /** Index into `VisitResult.individuals` of the child this line is about. */
  individualIndex: number;
  /** Product due for the child's age band: "SPAQ 1" (3-11m) or "SPAQ 2" (12-59m). */
  product: string;
  /** Pack actually handed over, when heard or seen. Recorded instead of `product`. */
  packGiven?: string;
  /**
   * delivered  - dose 1 given and watched by the worker;
   * refused    - caregiver declined after counselling (Unable to Deliver);
   * absent     - child or caregiver away, revisit (Unable to Deliver);
   * referred   - dose held, child referred (Referral);
   * not_due    - child outside 3-59 months, registered with no dose due.
   */
  status: 'delivered' | 'refused' | 'absent' | 'referred' | 'not_due';
  /** Required when status is 'referred'. HCM: the referral's reason. */
  referralReason?: ReferralReason;
  /**
   * The caregiver's reason for declining, in their own words. Dastak-only:
   * HCM's "Unable to Deliver: refused" has no comment field.
   */
  refusalReason?: string;
  /**
   * The adult who received the doses when the head is away. Dastak-only:
   * HCM has no field for the recipient.
   */
  recipientName?: string;
}

/**
 * The eligibility answers for one child under 5. HCM: the eligibility screen
 * (child sick, child having fever, SPAQ given before). null = not asked, for
 * example because the child was absent.
 */
export interface ChildEligibility {
  /** Index into `VisitResult.individuals` of the child. */
  individualIndex: number;
  sick: boolean | null;
  fever: boolean | null;
  /** SPAQ (or SP / AQ) given in the last month. */
  spaqRecently: boolean | null;
}

/** Something the worker must fix before this door can be filed. */
export interface Gap {
  type: 'mandatory_field' | 'sop' | 'delivery' | 'evidence';
  /** True when the record cannot be written to HCM until this is resolved. */
  blocking: boolean;
  /** 1 = read out first. 4 = mention last. */
  priority: 1 | 2 | 3 | 4;
  /** Exactly what the earphone should say. */
  spoken: string;
}

/**
 * How this door is filed in HCM. The mapping from each value to the actual
 * HCM records (household? beneficiary? task status?) is in specs/SUMMARY.md.
 */
export type HcmOutcome = 'delivered' | 'refused' | 'referred' | 'closed' | 'ineligible';

export interface VisitResult {
  household: VisitHousehold;
  individuals: VisitIndividual[];
  scenario: VisitScenario;
  /** The SOP check is Dastak-only: HCM's delivery checklist is not configurable. */
  sop: SopCheck[];
  /** One line per child under 5. */
  delivery: DeliveryLine[];
  /** One entry per child under 5. */
  eligibility: ChildEligibility[];
  gaps: Gap[];
  hcmOutcome: HcmOutcome;
  /** True when nothing blocking is outstanding and the visit can be filed. */
  allClear: boolean;
  /** The whole door, in one spoken sentence. */
  summarySpoken: string;
}

// ---------------------------------------------------------------------------
// Skip — the "dastak skip" shortcut
// ---------------------------------------------------------------------------

/**
 * A door the worker could not complete a visit at: door locked, nobody home,
 * or a refusal before any names were given.
 *
 * This is the SHORTCUT, not the general case. A refusal heard after names
 * were given is a full `VisitResult` with the refusal scenario — the worker
 * has already learned who lives there, and that is worth recording.
 * `SkipRecord` exists for the doors where there is nothing to learn.
 *
 * HCM's closed-household record takes the village, GPS accuracy and the head
 * of household's name — it has NO reason field, so `reason` and
 * `spokenReason` live only in Dastak's own record.
 */
export interface SkipRecord {
  visitId: string;
  /** Who skipped the door, as on `VisitCapture.workerId`. Optional: older phones do not send it. */
  workerId?: string;
  lat: number;
  lng: number;
  /** Base64 JPEG. The only evidence a skipped door leaves behind. */
  doorwayFrame: string;
  /** Dastak-only; HCM's closed household carries no reason. */
  reason: 'closed' | 'refused';
  /** The worker's own words, as transcribed. If none, the earphone asks. */
  spokenReason: string;
  /** Head of household's name, if a neighbour or sign gave one. HCM: closed household. */
  headName: string;
  /** How this skip is filed in HCM. See specs/SUMMARY.md for the mapping. */
  hcmOutcome: HcmOutcome;
}

// ---------------------------------------------------------------------------
// Voice commands
// ---------------------------------------------------------------------------

/**
 * The complete spoken command vocabulary (specs/smc-scenarios.md). The flow
 * is voice-only: every one of these must be reachable without touching the
 * phone. Every command starts with "dastak", so plain words like "okay",
 * "same" or "done" in ordinary speech are never commands.
 *
 *   dastak            start a visit at this door
 *   dastak_done       end the visit, hand the capture to the brain; repeated
 *                     until no blocking gap is left
 *   dastak_revisit    duplicate prompt: this is the recorded household, end
 *   dastak_new_house  duplicate prompt: a different household, continue
 *   dastak_skip       file a SkipRecord (closed / refused before names)
 *   dastak_confirm    accept the readback and write to HCM
 *   dastak_cancel     discard the visit, nothing recorded (still a proposal)
 */
export type Command =
  | 'dastak'
  | 'dastak_done'
  | 'dastak_revisit'
  | 'dastak_new_house'
  | 'dastak_skip'
  | 'dastak_confirm'
  | 'dastak_cancel';

export const COMMANDS: readonly Command[] = [
  'dastak',
  'dastak_done',
  'dastak_revisit',
  'dastak_new_house',
  'dastak_skip',
  'dastak_confirm',
  'dastak_cancel',
] as const;
