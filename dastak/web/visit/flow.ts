/**
 * The visit: one state machine joining web/voice, web/camera and the server.
 *
 * Commands change the state at once. The work they start is async, and `turn`
 * marks it stale when a later command (cancel, skip) has taken over.
 */

import type {
  Command,
  DuplicateCheckResponse,
  Gps,
  SkipRecord,
  VisitCapture,
  VisitResult,
} from '../../contracts/index.js';
import type { CameraModule } from '../camera/index.js';
import type { VoiceEngine, VoiceStatus } from '../voice/index.js';
import { findCommands, parseSegment, stripCommands } from '../voice/matcher.js';
import { SOUNDS_OFF, type SoundSettings } from '../voice/sounds.js';
import { headNameFromReply, headNameIn, reasonIn, type SkipReason } from './heard.js';

/**
 * Every line the visit speaks. The closing lines (`saved`, `cancelled`,
 * `cancelledAfterFailedSave`), `confirmToSave` and `answerDuplicateFirst` are `lines.close` in
 * config/sops/smc.json; a test keeps them equal, as this page has no build
 * step to read the file.
 */
export const SAY = {
  ready: 'Dastak ready. Say Dastak at each door.',
  checking: 'Checking',
  checkDosed: 'Check who already had a dose before giving any.',
  skipOnRevisit: 'This house is already recorded. Say Dastak done, or Dastak cancel.',
  stillOpen: 'Visit still open. Say Dastak confirm, skip or cancel.',
  stillChecking: 'Still checking. Please wait.',
  stillSaving: 'Still saving. Please wait.',
  nothingHeard: "I haven't heard anything yet. Carry on, then say Dastak done.",
  analyseFailed: "Couldn't check the visit. Say Dastak done again.",
  notReady: 'Not ready to save. Say Dastak done first.',
  doneAgain: 'Say Dastak done again first.',
  confirmFailed: "Couldn't save. Say Dastak confirm to try again.",
  skipFailed: "Couldn't save. Say Dastak skip to try again.",
  askReason: 'Is the house closed, or did they refuse?',
  askHead: "Say the head of household's name",
  saved: 'Saved. Say Dastak at the next door.',
  cancelled: 'Visit cancelled. Nothing recorded. Say Dastak at the next door.',
  cancelledAfterFailedSave: 'Visit cancelled. Part of it may already be saved. Say Dastak at the next door.',
  confirmToSave: 'Say Dastak confirm to save.',
  answerDuplicateFirst: 'Say Dastak revisit or Dastak new house first.',
  noGpsDone: 'No GPS fix. Step into the open, then say Dastak done again.',
  noGpsSkip: 'No GPS fix. Step into the open, then say Dastak skip again.',
} as const;

export interface Timings {
  /** How long "done" and "skip" wait for the camera and a GPS fix. */
  gpsMs: number;
  /** How long "Dastak" waits for a new fix when no held one will do (#461). */
  doorFixMs: number;
  duplicateMs: number;
  analyseMs: number;
  saveMs: number;
  /** One entry per resend of a failed save. */
  retryMs: readonly number[];
  /** Quiet needed after "Dastak skip", so the reason said after it is heard. */
  skipQuietMs: number;
  /** A skip goes ahead after this however much is still being said nearby. */
  skipMaxMs: number;
  /** How long a bare "Dastak" in an open visit waits for its second word (#470). */
  commandFollowMs: number;
}

export const TIMINGS: Timings = {
  gpsMs: 5000,
  doorFixMs: 3000,
  duplicateMs: 3000,
  analyseMs: 60_000,
  saveMs: 60_000,
  retryMs: [1000, 2000, 4000],
  skipQuietMs: 2500,
  skipMaxMs: 10_000,
  commandFollowMs: 1500,
};

/**
 * At "Dastak", the position held between doors runs the duplicate check at
 * once if it is younger than `maxAgeMs` (10 s, so it is not the door she
 * just left) and within `maxAccuracyM`, the
 * duplicate radius (`duplicateRadiusM` in config/tenants/kb.json; a test keeps
 * them equal, as this page has no build step to read the file) (#461).
 */
export const HELD_FIX = { maxAgeMs: 10_000, maxAccuracyM: 30 } as const;

/** `VisitCapture.round` in HCM is the campaign cycle. The MVP runs one. */
export const CAMPAIGN_ROUND = 1;
/** What web/camera returns for one visit, and what the request size allows. */
const MAX_FRAMES = 15;

export type FlowState =
  | 'off'
  | 'starting'
  | 'idle'
  | 'checking'
  | 'duplicate'
  | 'visit'
  | 'analysing'
  | 'reading'
  | 'skipping'
  | 'ask_reason'
  | 'ask_head'
  | 'saving';

/** Everything the demo screen shows. */
export interface Screen {
  state: FlowState;
  allClear: boolean;
  /** The correction round, 0 before the first "Dastak done". */
  round: number;
  heard: string;
  said: string;
  /** Whether the earphone said `said`: null while it is being said. */
  saidHeard: boolean | null;
  lastSave: string;
}

/**
 * What became of the duplicate check at this door. `late` is a check that ran
 * once a slow GPS fix arrived, after the visit had begun; `no fix` is none
 * ever arriving. No position: the status alone says whether it ran.
 */
export type DuplicateCheck =
  | 'not run'
  | 'no fix'
  | 'possible_match'
  | 'clear'
  | 'no answer'
  | 'late possible_match'
  | 'late clear'
  | 'late no answer';

/**
 * The "revisit or new house" question at this door, for the test log (#461).
 * It is asked at most once a visit, whether or not an answer is recognised.
 */
export interface DuplicateQuestion {
  asked: boolean;
  askedAt?: string;
  /** Held while she talked, then asked at "Dastak done". */
  askedAtDone?: boolean;
  /** "Dastak revisit" or "Dastak new house" was recognised. */
  answered: boolean;
  /** `none`: nothing recognised by "Dastak done", so the visit went on as a new house. */
  answer?: 'revisit' | 'new_house' | 'none';
  answeredAt?: string;
}

/**
 * The answer in one heard segment, for when the engine's commands miss it
 * (#461): a bare "Dastak" fired early, so "Dastak new house" was counted as
 * already acted on; or "Dastak" and "new house" came as two segments, which
 * `afterDastak` allows. A segment holding both answers is the earphone's own
 * question heard back, so it is no answer.
 */
export function duplicateAnswerIn(segment: string, afterDastak: boolean): 'revisit' | 'new_house' | null {
  const found = findCommands(segment);
  if (afterDastak) found.push(...findCommands(`dastak ${segment}`).slice(0, 1));
  const revisit = found.includes('dastak_revisit');
  if (revisit === found.includes('dastak_new_house')) return null;
  return revisit ? 'revisit' : 'new_house';
}

/** A command acted on during the visit, for the test log (#470). */
export interface CommandHeard {
  command: Command;
  /** "Dastak" came alone and the word after it was joined to it. */
  joined: boolean;
  at: string;
}

/** Number of words in `segment` that would finish a "Dastak": done, confirm, skip, cancel, revisit, new house. */
function commandWords(segment: string): number {
  const words = segment.toLowerCase().match(/[\p{L}\p{M}\p{N}']+/gu) ?? [];
  return words.filter((_, i) => findCommands(`dastak ${words.slice(i).join(' ')}`)[0] !== 'dastak').length;
}

/**
 * The command a bare "Dastak" becomes when the engine delivered its second
 * word apart (#470): the segment or partial starts with "confirm" (or done,
 * skip, cancel, revisit, new house), or with the whole "Dastak confirm" when
 * the "Dastak" already fired from a partial. Words before it mean it is not
 * the second word. A segment naming more than one is the earphone's own
 * line heard back ("confirm, skip or cancel"), so it is none.
 */
export function followingCommand(segment: string): Command | null {
  const first = parseSegment(segment)[0];
  if (!first) return null;
  const command = 'command' in first ? first.command : findCommands(`dastak ${segment}`)[0];
  if (!command || command === 'dastak' || commandWords(segment) > 1) return null;
  return command;
}

/** A filed visit or skip, for the test log. Cancelled visits are never reported. */
export interface VisitLog {
  outcome: 'Visit saved' | 'Skip saved';
  visitId: string;
  startedAt: string;
  rounds: number;
  gps: Gps | null;
  duplicateCheck: DuplicateCheck;
  /** The check ran at once on the position held between doors (#461). */
  duplicateCheckHeldFix: boolean;
  duplicateQuestion: DuplicateQuestion;
  /** Every command acted on during the visit, and whether it was joined from a split (#470). */
  commands: CommandHeard[];
  transcript: string;
  doorwayFrame: string;
  frames: string[];
  said: string[];
  /** Lines the phone could not speak, even after retrying: only on the screen. */
  unheard: string[];
  /** The phone voice each spoken line was said in, in the order they ended (#455). */
  voices: SpokenWith[];
  result?: VisitResult;
  /** The server's answer to the save. */
  receipt: unknown;
}

/** One spoken line and the phone voice that said it, for the test log. */
export interface SpokenWith {
  line: string;
  voice: string;
}

/** Told when a visit opens, then whether it was filed or dropped. */
export interface VisitLogger {
  start(): void;
  filed(log: VisitLog): void;
  dropped(): void;
}

export interface FlowDeps {
  voice: VoiceEngine;
  camera: CameraModule;
  fetch: typeof fetch;
  onChange?: (screen: Screen) => void;
  log?: VisitLogger;
  now?: () => Date;
  newId?: () => string;
  timings?: Partial<Timings>;
  /**
   * Which earphone sounds this phone plays (#445), read at each use. Absent or
   * all off: the spoken lines only, exactly as before sounds existed.
   */
  sounds?: () => SoundSettings;
}

interface Skip {
  /** Transcript length at "Dastak skip", so the words after it can be read. */
  after: number;
  /** When to stop waiting for quiet. */
  by: number;
  /** Transcript length once a question has been asked; the reply follows it. */
  replyFrom?: number;
  reason?: SkipReason;
  /** The worker's words without a reply that was only a name. */
  words?: string;
}

interface Visit {
  id: string;
  startedAt: string;
  doorway: Promise<void>;
  doorwayFrame: string;
  gps: Gps | null;
  frames: string[];
  /** Results received from analyse. */
  answered: number;
  round: number;
  /** The latest result that named anyone, sent with the next round. */
  previous?: VisitResult;
  /**
   * Every reminder line heard at this door, from every result, including one
   * that named nobody, and at "Dastak confirm": sent each round, and checked
   * at confirm so every reminder is heard at least once before a save.
   */
  remindersHeard: string[];
  /** Set only while the latest result is all clear. */
  confirmable?: { capture: VisitCapture; result: VisitResult };
  /** The latest "Dastak done" has not produced a result. */
  doneFailed: boolean;
  skip?: Skip;
  /** A skip that failed to save, resent unchanged. */
  unsavedSkip?: SkipRecord;
  saveFailed: boolean;
  /** "Revisit or new house": once asked, never asked again (#314, #461). */
  question: DuplicateQuestion;
  /** A bare "Dastak" while the question waits: the answer may be the next segment. */
  answerMayFollow: boolean;
  /** Commands acted on, for the test log (#470). */
  commands: CommandHeard[];
  /** A late match found while the worker was talking: asked at the next "Dastak done". */
  duplicateLater?: DuplicateCheckResponse;
  /** The question was asked at "Dastak done", so the answer goes on to the check. */
  analyseOnAnswer: boolean;
  matchedId?: string;
  /** What the duplicate check answered, for the test log. See `DuplicateCheck`. */
  duplicateCheck: DuplicateCheck;
  duplicateCheckHeldFix: boolean;
  /** Set by "Dastak revisit": the visit adds to this household. */
  householdId?: string;
  /** Camera problems, held until the worker is not expected to be talking. */
  warnings: string[];
  warned: Set<string>;
  /** Every line spoken during this visit. */
  said: string[];
  unheard: string[];
  voices: SpokenWith[];
}

interface Answer {
  status: number;
  body: unknown;
}

const spokenIn = (answer: Answer | null): string | undefined => {
  const spoken = (answer?.body as { spoken?: unknown } | null | undefined)?.spoken;
  return typeof spoken === 'string' && spoken ? spoken : undefined;
};

function isResult(body: unknown): body is VisitResult {
  const result = body as Partial<VisitResult> | null;
  return (
    !!result &&
    Array.isArray(result.gaps) &&
    Array.isArray(result.individuals) &&
    typeof result.summarySpoken === 'string'
  );
}

/** The server's "could not process this visit" answer: names nobody, one blocking evidence gap that is also its summary. */
function couldNotProcess(result: VisitResult): boolean {
  const [gap, ...more] = result.gaps;
  return (
    !result.individuals.length &&
    !more.length &&
    gap?.type === 'evidence' &&
    gap.blocking &&
    gap.spoken === result.summarySpoken
  );
}

/** A list of lines that rides along on a result outside the contract. */
function linesIn(result: VisitResult, key: 'remindersHeard' | 'remindersOpen'): string[] {
  const lines = (result as { remindersHeard?: unknown; remindersOpen?: unknown })[key];
  return Array.isArray(lines) ? lines.filter((line): line is string => typeof line === 'string') : [];
}

/** Reminders read per "Dastak confirm" that were never heard at this door. */
const CONFIRM_REMINDERS = 2;

function evenly<T>(items: T[], max: number): T[] {
  if (items.length <= max) return items;
  return Array.from({ length: max }, (_, i) => items[Math.round((i * (items.length - 1)) / (max - 1))]!);
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class VisitFlow {
  private state: FlowState = 'off';
  private visit: Visit | null = null;
  private turn = 0;
  private quiet: ReturnType<typeof setTimeout> | undefined;
  private voiceStatus: VoiceStatus = 'stopped';
  private heard = '';
  private said = '';
  private saidHeard: boolean | null = null;
  private lastSave = '';
  /** A bare "Dastak" in an open visit, waiting for its second word (#470). */
  private held: { visit: Visit; timer: ReturnType<typeof setTimeout>; closed: boolean } | null = null;
  private readonly timings: Timings;

  constructor(private readonly deps: FlowDeps) {
    this.timings = { ...TIMINGS, ...deps.timings };
    const { voice, camera } = deps;
    voice.on('command', (command) => this.command(command));
    voice.on('transcript', () => this.words());
    voice.on('partial', (text) => {
      if (text && this.state === 'skipping') this.waitForQuiet();
      if (text) this.joinIn(text, false);
    });
    voice.on('heard', (text) => {
      // Between visits nothing heard is shown; the engine sends none while idling.
      if (!this.visit) return;
      this.heard = text;
      this.changed();
      this.answerIn(this.visit, text);
      this.joinIn(text, true);
    });
    voice.on('error', (sentence) => void this.sayFailed(sentence));
    voice.on('said', ({ text, heard, voice: spokenIn }) => {
      if (!heard) this.visit?.unheard.push(text);
      if (heard && spokenIn) this.visit?.voices.push({ line: text, voice: spokenIn });
      if (text !== this.said) return;
      this.saidHeard = heard;
      this.changed();
    });
    voice.on('status', (status) => (this.voiceStatus = status));
    camera.onError(({ spoken }) => this.cameraProblem(spoken));
  }

  get screen(): Screen {
    return {
      state: this.state,
      allClear: !!this.visit?.confirmable,
      round: this.visit?.round ?? 0,
      heard: this.heard,
      said: this.said,
      saidHeard: this.saidHeard,
      lastSave: this.lastSave,
    };
  }

  /**
   * Call from the one tap of the shift: it opens the mic, camera, location and
   * audio. False means the voice engine gave up; tap again.
   */
  async startShift(): Promise<boolean> {
    if (this.state !== 'off') return true;
    this.to('starting');
    // Nothing is kept until the first "Dastak".
    this.deps.voice.idle();
    // Before any await, while the tap still counts as a gesture.
    const listening = this.deps.voice.start();
    const primed = this.primeCamera();
    const [ok] = await Promise.all([listening, primed]);
    if (!ok && this.voiceStatus === 'stopped') {
      this.to('off');
      return false;
    }
    await this.say(SAY.ready);
    this.to('idle');
    return true;
  }

  // -------------------------------------------------------------------------
  // Events
  // -------------------------------------------------------------------------

  /**
   * The engine can deliver "Dastak confirm" as "Dastak" and then "confirm"
   * (#470). In an open visit a bare "Dastak" waits `commandFollowMs` for its
   * second word before it does anything. At the door it opens the visit at
   * once, so the duplicate check is not delayed; while "revisit or new house"
   * waits it keeps its own handling (#461).
   */
  private command(command: Command): void {
    const visit = this.visit;
    if (visit && command === 'dastak' && this.state !== 'duplicate') return this.hold(visit);
    // The engine heard the whole command itself: any wait ends with it.
    this.release();
    this.act(command, false);
  }

  private hold(visit: Visit): void {
    clearTimeout(this.held?.timer);
    const timer = setTimeout(() => {
      if (this.held?.timer !== timer) return;
      this.held = null;
      if (this.visit === visit) this.act('dastak', false);
    }, this.timings.commandFollowMs);
    this.held = { visit, timer, closed: false };
  }

  private release(): void {
    clearTimeout(this.held?.timer);
    this.held = null;
  }

  /**
   * The second word of a held "Dastak", alone or at the start of the next
   * segment or partial. Acted on once the engine has finished with what it
   * heard: if it sends the command itself (a fresh "Dastak confirm"), only
   * that one counts.
   */
  private joinIn(text: string, committed: boolean): void {
    const held = this.held;
    if (!held || held.closed) return;
    const command = followingCommand(text);
    if (!command) {
      // Only the very next words can finish it; a "Dastak" alone changes nothing.
      if (committed && stripCommands(text)) held.closed = true;
      return;
    }
    queueMicrotask(() => {
      if (this.held !== held) return;
      this.release();
      if (this.visit === held.visit) this.act(command, true);
    });
  }

  private act(command: Command, joined: boolean): void {
    const state = this.state;
    const visit = this.visit;
    if (!visit) {
      // Idle: only "Dastak" counts. Before the shift has started it opens
      // nothing, so the engine goes back to dropping what it hears.
      if (command !== 'dastak') return;
      if (state === 'idle') void this.knock();
      else this.deps.voice.idle();
      return;
    }
    visit.commands.push({ command, joined, at: this.timestamp() });
    // "Revisit or new house" is asked once (#314). A bare "Dastak" while it
    // waits for an answer is often the earphone's own words heard back, so
    // nothing is said over it. Done or confirm with no answer recognised goes
    // on as a new house: the question is never asked again (#461).
    if (state === 'duplicate' && command !== 'dastak_revisit' && command !== 'dastak_new_house') {
      if (command === 'dastak_cancel') return this.cancel(visit);
      if (command === 'dastak_skip') return this.skip(visit);
      if (command === 'dastak_done' || command === 'dastak_confirm') return void this.answered(visit, 'none');
      visit.answerMayFollow = true;
      return;
    }
    if (command === 'dastak') return void this.say(SAY.stillOpen);
    if (state === 'saving') return this.stillWaiting(SAY.stillSaving);

    switch (command) {
      case 'dastak_cancel':
        return this.cancel(visit);
      case 'dastak_skip':
        // A skip files a new closed household, which a revisit must not.
        if (visit.householdId) return void this.say(SAY.skipOnRevisit);
        return this.skip(visit);
      case 'dastak_revisit':
      case 'dastak_new_house':
        if (state === 'duplicate') void this.answered(visit, command === 'dastak_revisit' ? 'revisit' : 'new_house');
        return;
      case 'dastak_done':
      case 'dastak_confirm':
        // The door check ('checking') has no tick, so it keeps its line.
        if (state === 'analysing') this.stillWaiting(SAY.stillChecking);
        else if (state === 'checking') void this.say(SAY.stillChecking);
        else if (state === 'ask_reason') void this.ask(visit, 'ask_reason', SAY.askReason);
        else if (state === 'ask_head') void this.ask(visit, 'ask_head', SAY.askHead);
        else if (state === 'visit') {
          if (command === 'dastak_done') void this.analyse(visit);
          else void this.confirm(visit);
        }
    }
  }

  private words(): void {
    const visit = this.visit;
    if (!visit) return;
    if (this.state === 'skipping') return this.waitForQuiet();
    if (this.state !== 'ask_reason' && this.state !== 'ask_head') return;
    const skip = visit.skip;
    if (skip?.replyFrom === undefined) return;
    const reply = this.deps.voice.transcript.slice(skip.replyFrom).trim();
    if (!reply) return;
    skip.replyFrom = undefined;
    if (this.state === 'ask_reason') {
      skip.reason = reasonIn(reply) ?? 'closed';
      this.nameThenFile(visit);
    } else {
      void this.fileSkip(visit, headNameFromReply(reply));
    }
  }

  /** An answer to "revisit or new house" that the commands missed (#461). */
  private answerIn(visit: Visit, segment: string): void {
    if (this.state !== 'duplicate') return;
    const answer = duplicateAnswerIn(segment, visit.answerMayFollow);
    if (answer) return void this.answered(visit, answer);
    // Only the very next words can finish a "Dastak" said alone.
    if (stripCommands(segment)) visit.answerMayFollow = false;
  }

  private cameraProblem(spoken: string): void {
    if (this.state === 'starting') return void this.say(spoken);
    const visit = this.visit;
    if (!visit || visit.warned.has(spoken)) return;
    visit.warned.add(spoken);
    visit.warnings.push(spoken);
  }

  // -------------------------------------------------------------------------
  // At the door
  // -------------------------------------------------------------------------

  private async knock(): Promise<void> {
    const { voice, camera } = this.deps;
    const turn = ++this.turn;
    const visit: Visit = {
      id: (this.deps.newId ?? (() => crypto.randomUUID()))(),
      startedAt: this.timestamp(),
      doorway: Promise.resolve(),
      doorwayFrame: '',
      gps: null,
      frames: [],
      answered: 0,
      round: 0,
      saveFailed: false,
      doneFailed: false,
      question: { asked: false, answered: false },
      answerMayFollow: false,
      commands: [],
      analyseOnAnswer: false,
      duplicateCheck: 'not run',
      duplicateCheckHeldFix: false,
      warnings: [],
      warned: new Set(),
      said: [],
      unheard: [],
      voices: [],
      remindersHeard: [],
    };
    this.visit = visit;
    voice.clearTranscript();
    this.deps.log?.start();
    this.to('checking');

    void camera.start();
    visit.doorway = camera.grabDoorwayFrame().then((frame) => {
      if (frame) visit.doorwayFrame = frame;
    });
    const fix = camera.getGps().then((gps) => {
      visit.gps ??= gps;
    });
    // The location watch stays on between doors, so a fresh, accurate position
    // is often already held: the check runs on it at once (#461). It is only
    // for the check; the visit's own fix is still the one saved.
    const held = camera.heldGps(HELD_FIX.maxAgeMs, HELD_FIX.maxAccuracyM);
    if (!held) await this.within(Promise.all([visit.doorway, fix]), this.timings.doorFixMs);
    if (turn !== this.turn) return;

    // No fix, a failure or a slow answer all mean "clear": never stall a door.
    const at = held ?? visit.gps;
    if (at) {
      visit.duplicateCheckHeldFix = !!held;
      if (await this.checkDuplicate(visit, turn, false, at)) return;
      if (turn !== this.turn) return;
    }
    await this.begin(visit, turn);
    // A cold fix can still miss the wait above. Then the check runs when the
    // fix comes, rather than never (#300).
    if (!at && turn === this.turn) void this.checkWhenFixed(visit, turn, fix);
  }

  /**
   * Ask the server whether this door was already visited. On a possible match
   * the worker is asked "revisit or new house" and this returns true.
   *
   * Asked at most once a visit, and never once answered (#314). A late check
   * only asks while the visit is still in its first listening turn: once
   * "Dastak done" has been said, the answer is dropped. If the worker has
   * started talking, it does not cut in: the next "Dastak done" asks it.
   */
  private async checkDuplicate(visit: Visit, turn: number, late: boolean, at: Gps): Promise<boolean> {
    const answer = await this.post(
      '/api/duplicate/check',
      { ...at, ...(visit.doorwayFrame ? { doorwayFrame: visit.doorwayFrame } : {}) },
      this.timings.duplicateMs,
    );
    if (turn !== this.turn || this.visit !== visit) return false;
    const check = answer?.status === 200 ? (answer.body as DuplicateCheckResponse | null) : null;
    const status = check?.status ?? 'no answer';
    visit.duplicateCheck = late ? `late ${status}` : status;
    if (check?.status !== 'possible_match') return false;
    if (visit.question.asked) return false;
    if (late && this.state !== 'visit') return false;
    if (late && this.deps.voice.transcript.trim()) {
      visit.duplicateLater = check;
      return false;
    }
    this.askDuplicate(visit, check, false);
    return true;
  }

  private askDuplicate(visit: Visit, check: DuplicateCheckResponse, atDone: boolean): void {
    visit.question = { asked: true, askedAt: this.timestamp(), askedAtDone: atDone, answered: false };
    visit.answerMayFollow = false;
    visit.duplicateLater = undefined;
    visit.matchedId = check.match?.householdId;
    visit.analyseOnAnswer = atDone;
    this.to('duplicate');
    void this.say(check.spoken);
  }

  /**
   * "Dastak revisit" or "Dastak new house": the visit starts, or its check goes
   * ahead. `none` is done or confirm with no answer recognised: the visit goes
   * on as a new house and its check goes ahead, without asking again (#461).
   */
  private async answered(visit: Visit, answer: 'revisit' | 'new_house' | 'none'): Promise<void> {
    Object.assign(visit.question, { answered: answer !== 'none', answer, answeredAt: this.timestamp() });
    const revisit = answer === 'revisit';
    if (revisit) visit.householdId = visit.matchedId;
    const turn = ++this.turn;
    if (!visit.analyseOnAnswer) {
      await this.begin(visit, turn);
      if (answer === 'none' && turn === this.turn) await this.analyse(visit);
      return;
    }
    visit.analyseOnAnswer = false;
    this.to('checking');
    if (revisit) {
      await this.say(SAY.checkDosed);
      if (turn !== this.turn) return;
    }
    this.to('visit');
    await this.analyse(visit);
  }

  private async checkWhenFixed(visit: Visit, turn: number, fix: Promise<unknown>): Promise<void> {
    await fix;
    if (turn !== this.turn || this.visit !== visit) return;
    if (!visit.gps) {
      visit.duplicateCheck = 'no fix';
      return;
    }
    if (this.state !== 'visit') return;
    await this.checkDuplicate(visit, turn, true, visit.gps);
  }

  private async begin(visit: Visit, turn: number): Promise<void> {
    this.to('checking');
    if (visit.householdId) {
      await this.say(SAY.checkDosed);
      if (turn !== this.turn) return;
    }
    await this.sayWarnings(visit);
    if (turn !== this.turn) return;
    this.deps.voice.playTone('start');
    this.to('visit');
  }

  private cancel(visit: Visit): void {
    this.turn++;
    // Whatever was queued for this visit stops now: only the cancel line is said.
    this.deps.voice.hush();
    this.deps.log?.dropped();
    this.end(visit.saveFailed ? SAY.cancelledAfterFailedSave : SAY.cancelled);
  }

  /**
   * Close the visit, drop its words, pictures and position, and wait for the
   * next "Dastak" with nothing kept. The closing line is queued like any other.
   */
  private end(closing: string): void {
    clearTimeout(this.quiet);
    this.visit = null;
    void this.deps.camera.stop();
    this.deps.voice.idle();
    this.heard = '';
    this.to('idle');
    void this.say(closing);
  }

  // -------------------------------------------------------------------------
  // Done and confirm
  // -------------------------------------------------------------------------

  private async analyse(visit: Visit): Promise<void> {
    const { voice, camera } = this.deps;
    if (!voice.transcript.trim()) return void this.say(SAY.nothingHeard);
    // A late match held back while she talked: asked now, before any must-fix.
    if (visit.duplicateLater && !visit.question.asked) {
      this.turn++;
      return this.askDuplicate(visit, visit.duplicateLater, true);
    }
    const turn = ++this.turn;
    visit.unsavedSkip = undefined;
    // An earlier all clear does not cover what has been said since.
    visit.confirmable = undefined;
    visit.doneFailed = true;
    visit.round = visit.answered + 1;
    this.to('analysing');
    voice.playTone('briefing_done');
    // With the tick on, the wait is heard as ticks instead.
    if (!this.sounds.processing) void this.say(SAY.checking);

    const endedAt = this.timestamp();
    const gps = await this.fix(visit);
    if (turn !== this.turn) return;
    const frames = await camera.stop();
    visit.frames = evenly([...visit.frames, ...frames], MAX_FRAMES);
    if (turn !== this.turn) return;
    if (!gps) {
      await this.sayFailed(SAY.noGpsDone);
      return this.resume(visit, turn);
    }

    const capture: VisitCapture = {
      visitId: visit.id,
      // There is no login yet.
      workerId: '',
      startedAt: visit.startedAt,
      endedAt,
      gps,
      doorwayFrame: visit.doorwayFrame,
      frames: visit.frames,
      transcript: voice.transcript,
      round: visit.round,
      ...(visit.householdId ? { householdId: visit.householdId } : {}),
    };
    const answer = await this.post(
      '/api/visit/analyse',
      {
        ...capture,
        ...(visit.previous ? { previous: visit.previous } : {}),
        ...(visit.remindersHeard.length ? { remindersHeard: visit.remindersHeard } : {}),
      },
      this.timings.analyseMs,
    );
    if (turn !== this.turn) return;

    const result = answer?.status === 200 && isResult(answer.body) ? answer.body : null;
    if (!result) {
      await this.sayFailed(spokenIn(answer) ?? SAY.analyseFailed);
      return this.resume(visit, turn);
    }
    visit.answered++;
    for (const line of linesIn(result, 'remindersHeard')) {
      if (!visit.remindersHeard.includes(line)) visit.remindersHeard.push(line);
    }
    // The server's "could not process" result names nobody; keep the earlier one.
    if (result.individuals.length) visit.previous = result;
    visit.confirmable = result.allClear ? { capture, result } : undefined;
    // The server's "could not process" result is a failure too: its one gap blocks as evidence.
    visit.doneFailed = result.gaps.some((gap) => gap.type === 'evidence' && gap.blocking);
    this.to('reading');
    if (couldNotProcess(result) && this.sounds.failed) void this.deps.voice.cue('failed');
    const lines = result.gaps.map((gap) => gap.spoken);
    // Empty while reminders are left: nothing is said after them.
    if ((result.allClear || !lines.length) && result.summarySpoken) lines.push(result.summarySpoken);
    for (const line of lines) {
      await this.say(line);
      if (turn !== this.turn) return;
    }
    await this.resume(visit, turn, true);
  }

  /** Listen and watch again for the next round. */
  private async resume(visit: Visit, turn: number, briefed = false): Promise<void> {
    if (turn !== this.turn) return;
    await this.sayWarnings(visit);
    if (turn !== this.turn) return;
    if (briefed) this.deps.voice.playTone('briefing_done');
    this.listen();
  }

  private listen(): void {
    void this.deps.camera.start();
    this.to('visit');
  }

  private async confirm(visit: Visit): Promise<void> {
    if (!visit.confirmable) return void this.say(visit.doneFailed ? SAY.doneAgain : SAY.notReady);
    const turn = ++this.turn;
    const { capture, result } = visit.confirmable;
    // Every reminder is heard at least once before a save, acted on or not (#314).
    const unheard = linesIn(result, 'remindersOpen')
      .filter((line) => !visit.remindersHeard.includes(line))
      .slice(0, CONFIRM_REMINDERS);
    if (unheard.length) {
      visit.remindersHeard.push(...unheard);
      for (const line of [...unheard, SAY.confirmToSave]) {
        await this.say(line);
        if (turn !== this.turn) return;
      }
      return;
    }
    this.to('saving');
    // Confirm needs neither picture, so they are not sent again. The visit ends
    // here, at "Dastak confirm", not at the last "Dastak done": the readback and
    // any talk after it are part of the visit. Resends keep this same time.
    const body = {
      capture: { ...capture, endedAt: this.timestamp(), doorwayFrame: '', frames: [], round: CAMPAIGN_ROUND },
      result,
    };
    const answer = await this.save('/api/visit/confirm', body);
    if (turn !== this.turn) return;
    if (answer?.status === 200) return this.saved('Visit saved', answer);

    // A refusal (4xx) wrote nothing; anything else may have written part.
    visit.saveFailed ||= !answer || answer.status >= 500;
    this.lastSave = 'Visit not saved';
    // 422 means the server still sees a blocking gap, and says which.
    if (answer?.status === 422) visit.confirmable = undefined;
    await this.sayFailed((answer?.status === 422 && spokenIn(answer)) || SAY.confirmFailed);
    if (turn === this.turn) this.listen();
  }

  /** Post a write, resending on a lost or failed answer. Writes never duplicate. */
  private async save(url: string, body: unknown): Promise<Answer | null> {
    let answer = await this.post(url, body, this.timings.saveMs);
    for (const [attempt, wait] of this.timings.retryMs.entries()) {
      if (answer && answer.status < 500) break;
      const spoken = spokenIn(answer);
      if (attempt === 0 && spoken) await this.sayFailed(spoken);
      await sleep(wait);
      answer = await this.post(url, body, this.timings.saveMs);
    }
    return answer;
  }

  private saved(what: VisitLog['outcome'], answer: Answer): void {
    const record = answer.body as { dastakRecordSaved?: boolean } | null;
    this.lastSave =
      record?.dastakRecordSaved === false ? `${what} to HCM. Dastak's own record failed` : what;
    // The chime is queued before the closing line; the old tone played over its start.
    if (this.sounds.saved) void this.deps.voice.cue('saved');
    else this.deps.voice.playTone('saved');
    const visit = this.visit!;
    this.deps.log?.filed({
      outcome: what,
      visitId: visit.id,
      startedAt: visit.startedAt,
      rounds: visit.answered,
      gps: visit.gps,
      duplicateCheck: visit.duplicateCheck,
      duplicateCheckHeldFix: visit.duplicateCheckHeldFix,
      duplicateQuestion: { ...visit.question },
      commands: visit.commands.map((heard) => ({ ...heard })),
      transcript: this.deps.voice.transcript,
      doorwayFrame: visit.doorwayFrame,
      frames: visit.frames,
      said: visit.said,
      unheard: visit.unheard,
      voices: visit.voices,
      result: visit.confirmable?.result ?? visit.previous,
      receipt: answer.body,
    });
    this.end(SAY.saved);
  }

  // -------------------------------------------------------------------------
  // Skip
  // -------------------------------------------------------------------------

  private skip(visit: Visit): void {
    this.turn++;
    if (visit.unsavedSkip) return void this.sendSkip(visit, visit.unsavedSkip);
    visit.skip = {
      after: this.deps.voice.transcript.length,
      by: Date.now() + this.timings.skipMaxMs,
    };
    this.to('skipping');
    this.waitForQuiet();
  }

  private waitForQuiet(): void {
    clearTimeout(this.quiet);
    const turn = this.turn;
    const left = (this.visit?.skip?.by ?? 0) - Date.now();
    this.quiet = setTimeout(
      () => {
        const visit = this.visit;
        if (turn === this.turn && visit && this.state === 'skipping') this.reasonThenName(visit);
      },
      Math.min(this.timings.skipQuietMs, left),
    );
  }

  private reasonThenName(visit: Visit): void {
    const skip = visit.skip!;
    const all = this.deps.voice.transcript;
    const reason = reasonIn(all.slice(skip.after)) ?? reasonIn(all);
    if (!reason) return void this.ask(visit, 'ask_reason', SAY.askReason);
    skip.reason = reason;
    this.nameThenFile(visit);
  }

  private nameThenFile(visit: Visit): void {
    const transcript = this.deps.voice.transcript;
    visit.skip!.words = transcript;
    const name = visit.previous?.household.headName || headNameIn(transcript);
    if (name) void this.fileSkip(visit, name);
    else void this.ask(visit, 'ask_head', SAY.askHead);
  }

  private async ask(visit: Visit, state: 'ask_reason' | 'ask_head', question: string): Promise<void> {
    const turn = this.turn;
    visit.skip!.replyFrom = undefined;
    this.to(state);
    await this.say(question);
    // The mic was muted, so whatever arrives from here on is the reply.
    if (turn === this.turn && this.state === state) {
      visit.skip!.replyFrom = this.deps.voice.transcript.length;
    }
  }

  private async fileSkip(visit: Visit, headName: string): Promise<void> {
    const turn = ++this.turn;
    const { reason = 'closed', words = '' } = visit.skip!;
    this.to('saving');
    await this.within(visit.doorway, this.timings.gpsMs);
    const gps = await this.fix(visit);
    if (turn !== this.turn) return;
    if (!gps) {
      await this.sayFailed(SAY.noGpsSkip);
      if (turn === this.turn) this.listen();
      return;
    }
    await this.sendSkip(visit, {
      visitId: visit.id,
      // There is no login yet, as on the capture.
      workerId: '',
      lat: gps.lat,
      lng: gps.lng,
      doorwayFrame: visit.doorwayFrame,
      reason,
      spokenReason: words.trim(),
      headName,
      hcmOutcome: 'closed',
    });
  }

  private async sendSkip(visit: Visit, record: SkipRecord): Promise<void> {
    const turn = ++this.turn;
    this.to('saving');
    const answer = await this.save('/api/visit/skip', record);
    if (turn !== this.turn) return;
    if (answer?.status === 200) return this.saved('Skip saved', answer);
    visit.unsavedSkip = record;
    visit.saveFailed ||= !answer || answer.status >= 500;
    this.lastSave = 'Skip not saved';
    await this.sayFailed(SAY.skipFailed);
    if (turn === this.turn) this.listen();
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  private async primeCamera(): Promise<void> {
    const { camera } = this.deps;
    // Raises the camera and location permission prompts while a tap is possible.
    if (await camera.start()) await this.within(camera.getGps(), this.timings.gpsMs);
    await camera.stop();
  }

  /** The door's fix; failing that, another try. */
  private async fix(visit: Visit): Promise<Gps | null> {
    if (!visit.gps) {
      const gps = await this.within(this.deps.camera.getGps(), this.timings.gpsMs);
      visit.gps ??= gps ?? null;
    }
    return visit.gps;
  }

  /** The promise's value, or undefined once `ms` has passed. */
  private async within<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<undefined>((resolve) => (timer = setTimeout(resolve, ms)));
    try {
      return await Promise.race([promise, late]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Null for no answer: offline, too slow, or not JSON from a 200. */
  private async post(url: string, body: unknown, ms: number): Promise<Answer | null> {
    const abort = new AbortController();
    // Unbound: the browser's fetch throws when called as a method of `deps`.
    const { fetch } = this.deps;
    const send = async (): Promise<Answer> => {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: abort.signal,
      });
      return { status: response.status, body: await response.json().catch(() => null) };
    };
    try {
      const answer = await this.within(send(), ms);
      if (!answer) abort.abort();
      return answer ?? null;
    } catch {
      return null;
    }
  }

  private async sayWarnings(visit: Visit): Promise<void> {
    while (this.visit === visit && visit.warnings.length) await this.say(visit.warnings.shift()!);
  }

  private say(text: string): Promise<void> {
    this.said = text;
    this.saidHeard = null;
    this.visit?.said.push(text);
    this.changed();
    return this.deps.voice.speak(text);
  }

  /** A failure line, after the failed sound when it is on. Both are queued in order. */
  private sayFailed(text: string): Promise<void> {
    if (this.sounds.failed) void this.deps.voice.cue('failed');
    return this.say(text);
  }

  /** A command while the visit is checked or saved: the tick (again) if on, else the line. */
  private stillWaiting(line: string): void {
    if (this.sounds.processing) this.deps.voice.startTicking();
    else void this.say(line);
  }

  private get sounds(): SoundSettings {
    return this.deps.sounds?.() ?? SOUNDS_OFF;
  }

  private to(state: FlowState): void {
    this.state = state;
    // The tick runs only while the visit is checked or saved; the engine also ends it at any line.
    if (this.sounds.processing) {
      if (state === 'analysing' || state === 'saving') this.deps.voice.startTicking();
      else this.deps.voice.stopTicking();
    }
    this.changed();
  }

  private timestamp(): string {
    return (this.deps.now?.() ?? new Date()).toISOString();
  }

  private changed(): void {
    this.deps.onChange?.(this.screen);
  }
}
