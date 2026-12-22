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

/** One product line of the delivery. HCM: a TaskResource on the project task. */
export interface DeliveryLine {
  /** HCM: task resource `productVariantId`. Resolved from the tenant config. */
  productVariantId: string;
  /** Human name, for reading aloud. */
  product: string;
  /** What the quantity rule says this household should get. */
  due: number;
  /** What the brain counted as actually handed over (speech + frames). */
  counted: number;
  status: 'delivered' | 'partial' | 'not_delivered';
  /** Who took it, when that is not the head. */
  recipientName?: string;
  /**
   * Why `counted` differs from `due`, in the worker's words.
   * HCM: task resource `deliveryComment` (≤1000 chars; the DB column is still
   * named `reasonIfNotDelivered`). There is no `reason` field on the task
   * itself — the task-level reason is carried by `status`.
   */
  reason?: string;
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
  sop: SopCheck[];
  delivery: DeliveryLine[];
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
 * A door the worker could not complete a visit at: nobody in, the occupant
 * turned them away at the threshold, or the household plainly does not qualify.
 *
 * This is the SHORTCUT, not the general case. A refusal heard partway through
 * a real conversation is a full `VisitResult` with the refusal scenario — the
 * worker has already learned who lives there, and that is worth recording.
 * `SkipRecord` exists for the doors where there is nothing to learn.
 */
export interface SkipRecord {
  visitId: string;
  lat: number;
  lng: number;
  /** Base64 JPEG. The only evidence a skipped door leaves behind. */
  doorwayFrame: string;
  reason: 'closed' | 'refused' | 'ineligible';
  /** The worker's own words, as transcribed. */
  spokenReason: string;
  /** How this skip is filed in HCM. See specs/SUMMARY.md for the mapping. */
  hcmOutcome: HcmOutcome;
}

// ---------------------------------------------------------------------------
// Voice commands
// ---------------------------------------------------------------------------

/**
 * The complete spoken command vocabulary. The flow is voice-only: every one of
 * these must be reachable without touching the phone.
 *
 *   dastak       start a visit at this door
 *   dastak_done  end the visit, hand the capture to the brain
 *   dastak_skip  file a SkipRecord and move on
 *   same         yes, this is the household the readback just described
 *   new          no, this is a different household
 *   okay         acknowledge the readback and file it
 */
export type Command = 'dastak' | 'dastak_done' | 'dastak_skip' | 'same' | 'new' | 'okay';

export const COMMANDS: readonly Command[] = [
  'dastak',
  'dastak_done',
  'dastak_skip',
  'same',
  'new',
  'okay',
] as const;
