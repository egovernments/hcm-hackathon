import { VoiceEngine, type Command, type ToneKind, type VoiceStatus } from './engine.js';
import { findCommands, parseSegment, partsAfter, settledCommands, type Part } from './matcher.js';
import { audioMessage, readMessage, scribeUrl } from './scribe.js';
import { SpeechQueue, type Said, type Spoken } from './speaker.js';
import { SOUND_GAP_MS, Ticker, type SoundKind } from './sounds.js';
import { VoiceGate } from './gate.js';
import { trustCommitted, trustUncommitted, type ScoredWord } from './trust.js';

export interface Socket {
  send(data: string): void;
  close(): void;
}

export interface SocketHandlers {
  message(data: string): void;
  /** `code` is the WebSocket close code, when there is one. */
  closed(code?: number): void;
}

export interface Mic {
  /** Which microphone and settings are in use, for the test page. */
  readonly description: string;
  close(): void;
}

export interface Access {
  token: string;
  keyTerms: string[];
}

/** The browser and our server, as far as the engine needs them. Faked in the tests. */
export interface VoiceEnv {
  /** Rejects with a numeric `status` when the server answered with an error. */
  fetchToken(): Promise<Access>;
  openSocket(url: string, handlers: SocketHandlers): Socket;
  /** `onAudio` receives 16 kHz mono PCM. */
  openMic(onAudio: (pcm: Int16Array) => void, onLost: () => void): Promise<Mic>;
  /**
   * Resolves `failed` when the phone could not say it, even after retrying; as
   * a `Said`, also the voice that spoke it (#455).
   */
  say(text: string): Promise<Spoken | Said | void>;
  hush(): void;
  tone(kind: ToneKind): void;
  /** Starts a sound (#445) and returns how many milliseconds it lasts. */
  sound(kind: SoundKind): number;
  onMediaKey(press: () => void): () => void;
  /** Called synchronously from start(), while the tap still counts as a gesture. */
  unlock(): void;
}

/** The guards against words nobody said. See NOTES.md, "Words nobody said". */
export interface Guards {
  /** Send room noise as silence. */
  gate: boolean;
  /** Drop one- or two-word commits not confidently heard. Off: it can drop a quiet "Yes". */
  confidence: boolean;
  /** On a drop, keep left-over uncommitted text only if it is three words or more. */
  dropShort: boolean;
}

export const DEFAULT_GUARDS: Readonly<Guards> = { gate: true, confidence: false, dropShort: true };

export const SPOKEN = {
  signalLost: 'Signal lost, reconnecting',
  noSignal: 'No signal yet, still trying',
  noService: 'Voice service not available, still trying',
  micBlocked: 'Microphone blocked. Allow the microphone for Dastak in Chrome settings.',
  micInsecure: 'Microphone needs a secure page. Open Dastak over H T T P S.',
  micFailed: 'Microphone not working. Check the phone.',
} as const;

export const RETRY_MS = [500, 1000, 2000, 4000, 8000, 10_000];
export const CONNECT_TIMEOUT_MS = 8000;
/** Keepalives arrive every 2 s, so this long without one means a dead line. */
export const SILENT_SERVER_MS = 8000;
/** A drop mended faster than this is not announced: the worker would only hear noise. */
export const QUIET_RECONNECT_MS = 3000;
/** A session this old counts as recovered. */
export const STABLE_MS = 10_000;
export const SILENT_MIC_MS = 4000;
/** A bare "Dastak" this long unchanged in a partial is not followed by "done". Matches the server's pause. */
export const SETTLE_MS = 800;
/** The scored copy of a commit follows at once; without it, short text is dropped. */
export const SCORES_WAIT_MS = 1000;
export const ECHO_TAIL_MS = 300;
export const MEDIA_KEY_DEBOUNCE_MS = 800;
const TICK_MS = 250;

interface Session {
  socket?: Socket;
  ready: boolean;
  heardAt: number;
  partial: string;
  partialAt: number;
  /** Commands in the current segment already acted on from partials. */
  fired: number;
  /** Which command in the current segment (counted from 1) ended idling, when a partial fired it. */
  opened?: number;
  /** A commit waiting for its scored copy. */
  pending?: { text: string; fired: number; opened: number; at: number };
  /** A scored copy that came before its commit. */
  scored?: { text: string; words: ScoredWord[] };
  connectTimer?: ReturnType<typeof setTimeout>;
  stableTimer?: ReturnType<typeof setTimeout>;
  settle(ready: boolean): void;
}

export class ElevenLabsVoiceEngine extends VoiceEngine {
  private readonly speaker: SpeechQueue;
  private running = false;
  /** Bumped by start() and stop(), so late answers from an old run are dropped. */
  private run = 0;
  private attempt = 0;
  private started = Promise.resolve(false);
  private session: Session | null = null;
  private mic: Mic | null = null;
  private openingMic = false;
  private micWarned = false;
  private audioAt = 0;
  private ticker: ReturnType<typeof setInterval> | undefined;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private announceTimer: ReturnType<typeof setTimeout> | undefined;
  private retries = 0;
  private outage = false;
  /** The current outage has been said out loud. */
  private announced = false;
  private everConnected = false;
  private status: VoiceStatus = 'stopped';
  private speaking = false;
  private mutedUntil = 0;
  /** When the last line or sound in the queue finished (Date.now()). */
  private quietSince = 0;
  /** When the last sound ends (Date.now()). Lines wait for it, plus SOUND_GAP_MS. */
  private soundUntil = 0;
  /** When the last line finished, said or not (Date.now()). A sound waits SOUND_GAP_MS after it. */
  private lineEnded = 0;
  private readonly processing: Ticker;
  private lastCommand: Command | null = null;
  private pressedAt = -Infinity;
  private releaseMediaKey: (() => void) | undefined;

  private readonly gate: VoiceGate | null;
  /** Which guards against phantom words are on. Fixed for the engine's life. */
  readonly guards: Readonly<Guards>;

  constructor(
    private readonly env: VoiceEnv,
    guards: Partial<Guards> = {},
  ) {
    super();
    this.guards = Object.freeze({ ...DEFAULT_GUARDS, ...defined(guards) });
    this.gate = this.guards.gate ? new VoiceGate() : null;
    this.speaker = new SpeechQueue(
      async (text) => {
        try {
          return await env.say(text);
        } finally {
          this.lineEnded = Date.now();
        }
      },
      () => env.hush(),
      (busy) => {
        this.speaking = busy;
        if (!busy) {
          this.mutedUntil = Date.now() + ECHO_TAIL_MS;
          this.quietSince = Date.now();
        }
      },
      (text, spoken, voice) => {
        if (spoken === 'hushed') return;
        // Played while the mic is still muted, so the tone is not sent as speech.
        if (spoken === 'failed') env.tone('unheard');
        this.emit('said', { text, heard: spoken === 'spoken', ...(voice ? { voice } : {}) });
      },
      () => this.soundUntil + SOUND_GAP_MS - Date.now(),
    );
    // A tick never falls on a line or sound, nor in the gap just after one.
    this.processing = new Ticker(
      () => this.sound('processing'),
      () => this.speaking || Date.now() < this.quietSince + SOUND_GAP_MS,
    );
  }

  get micDescription(): string {
    return this.mic?.description ?? 'no microphone';
  }

  start(): Promise<boolean> {
    if (!this.running) {
      this.running = true;
      this.started = this.begin(++this.run);
    }
    return this.started;
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;
    this.run++;
    clearInterval(this.ticker);
    clearTimeout(this.retryTimer);
    clearTimeout(this.announceTimer);
    this.announceTimer = undefined;
    this.endSession();
    this.mic?.close();
    this.mic = null;
    this.releaseMediaKey?.();
    this.processing.stop();
    this.speaker.clear();
    this.lastCommand = null;
    this.setStatus('stopped');
  }

  speak(text: string): Promise<void> {
    // Before the line is queued, so no tick can fall between now and its start.
    this.processing.stop();
    return this.speaker.speak(text);
  }

  hush(): void {
    this.processing.stop();
    this.speaker.clear();
  }

  playTone(kind: ToneKind): void {
    this.env.tone(kind);
  }

  cue(kind: SoundKind): Promise<void> {
    this.processing.stop();
    return this.speaker.play(async () => {
      const after = this.lineEnded + SOUND_GAP_MS - Date.now();
      if (after > 0) await new Promise((resolve) => setTimeout(resolve, after));
      const ms = this.sound(kind);
      // Held in the queue while it plays: the mic stays muted and nothing is said over it.
      await new Promise((resolve) => setTimeout(resolve, ms));
    });
  }

  startTicking(): void {
    this.processing.start();
  }

  stopTicking(): void {
    this.processing.stop();
  }

  private sound(kind: SoundKind): number {
    const ms = this.env.sound(kind);
    this.soundUntil = Date.now() + ms;
    return ms;
  }

  private async begin(run: number): Promise<boolean> {
    this.env.unlock();
    console.info('voice guards:', describeGuards(this.guards));
    this.retries = 0;
    this.outage = false;
    this.announced = false;
    this.everConnected = false;
    this.openingMic = false;
    this.setStatus('connecting');
    try {
      const mic = await this.openMic(run);
      if (run !== this.run) {
        mic.close();
        return false;
      }
      this.mic = mic;
    } catch (error) {
      if (run !== this.run) return false;
      this.running = false;
      this.emit('error', describeMicError(error));
      this.setStatus('stopped');
      return false;
    }
    this.audioAt = Date.now();
    this.micWarned = false;
    this.releaseMediaKey = this.env.onMediaKey(() => this.repeatLast());
    this.ticker = setInterval(() => this.tick(), TICK_MS);
    return this.connect();
  }

  private openMic(run: number): Promise<Mic> {
    return this.env.openMic(
      (pcm) => {
        if (run === this.run) this.hear(pcm);
      },
      // Picked up by the next tick.
      () => {
        this.audioAt = 0;
      },
    );
  }

  private hear(pcm: Int16Array): void {
    this.audioAt = Date.now();
    this.micWarned = false;
    const session = this.session;
    if (!session?.ready) return;
    // Silence rather than nothing: the server closes an idle socket after 15 s.
    const muted = this.speaking || this.audioAt < this.mutedUntil;
    if (muted) this.gate?.reset();
    const sent = muted ? new Int16Array(pcm.length) : (this.gate?.push(pcm) ?? pcm);
    session.socket?.send(audioMessage(sent));
  }

  private async connect(): Promise<boolean> {
    const attempt = ++this.attempt;
    const run = this.run;
    const stale = () => run !== this.run || attempt !== this.attempt;
    this.setStatus(this.outage ? 'reconnecting' : 'connecting');

    let access: Access;
    try {
      access = await this.env.fetchToken();
    } catch (error) {
      if (stale()) return false;
      console.warn('voice token:', error instanceof Error ? error.message : error);
      const answered = typeof (error as { status?: unknown } | null)?.status === 'number';
      this.lost(answered ? SPOKEN.noService : undefined);
      return false;
    }
    if (stale()) return false;

    return new Promise((resolve) => {
      const session: Session = {
        ready: false,
        heardAt: Date.now(),
        partial: '',
        partialAt: 0,
        fired: 0,
        settle: resolve,
      };
      this.session = session;
      const fail = (code?: number) => {
        if (this.session !== session) return;
        // The close code only: the reason text comes from the server.
        if (code !== undefined) console.warn('speech service closed:', code);
        this.lost();
      };
      session.connectTimer = setTimeout(() => fail(), CONNECT_TIMEOUT_MS);
      try {
        session.socket = this.env.openSocket(scribeUrl(access.token, access.keyTerms, this.guards.confidence), {
          message: (data) => this.receive(session, data),
          closed: fail,
        });
      } catch {
        fail();
      }
    });
  }

  private receive(session: Session, data: string): void {
    if (session !== this.session) return;
    session.heardAt = Date.now();
    const event = readMessage(data);
    if (event.type === 'ready') {
      session.ready = true;
      this.everConnected = true;
      clearTimeout(this.announceTimer);
      this.announceTimer = undefined;
      clearTimeout(session.connectTimer);
      session.stableTimer = setTimeout(() => {
        this.retries = 0;
        this.outage = false;
        this.announced = false;
      }, STABLE_MS);
      this.setStatus('listening');
      session.settle(true);
    } else if (event.type === 'partial') {
      // Keepalives repeat the last partial; only new words count as a change.
      if (event.text === session.partial) return;
      session.partial = event.text;
      session.partialAt = Date.now();
      this.emit('partial', event.text);
      this.early(session, false);
    } else if (event.type === 'committed') {
      const fired = session.fired;
      const opened = session.opened ?? 0;
      session.partial = '';
      session.fired = 0;
      session.opened = undefined;
      this.emit('partial', '');
      const scored = session.scored;
      session.scored = undefined;
      // Without the confidence guard no scores are asked for, so nothing to wait for.
      // While idling the words are dropped anyway, so only a segment that ends it waits:
      // held back, the words could reach the next visit after its "Dastak".
      const unscored =
        !this.guards.confidence || (this.idling && !findCommands(event.text).includes('dastak'));
      if (unscored) this.commit(event.text, fired, opened, undefined);
      else if (scored?.text === event.text) this.commit(event.text, fired, opened, scored.words);
      else session.pending = { text: event.text, fired, opened, at: Date.now() };
    } else if (event.type === 'scored') {
      if (!this.guards.confidence) return;
      const pending = session.pending;
      if (pending?.text === event.text) {
        session.pending = undefined;
        this.commit(pending.text, pending.fired, pending.opened, event.words);
      } else {
        session.scored = { text: event.text, words: event.words };
      }
    } else if (event.type === 'failed') {
      console.warn('speech service:', event.reason);
      this.lost();
    }
  }

  /**
   * `fired` commands at the start of the segment were already acted on from
   * partials. With the confidence guard, short text that was not confidently
   * heard is dropped; commands in the same segment still count.
   *
   * While idling, nothing before the "Dastak" that ends it is kept or shown.
   * `opened` says which command did so, when a partial already fired it.
   */
  private commit(segment: string, fired: number, opened: number, words: ScoredWord[] | undefined): void {
    if (!segment.trim()) return;
    const all = parseSegment(segment);
    this.emit('heard', opened ? spokenParts(fromCommand(all, opened)) : segment);
    const parts = partsAfter(all, fired);
    const text = parts.flatMap((part) => ('text' in part ? [part.text] : [])).join(' ');
    const trusted = !this.guards.confidence || trustCommitted(text, words);
    parts.forEach((part, i) => {
      if ('text' in part) {
        if (trusted) this.keep(part.text);
        return;
      }
      const idling = this.idling;
      this.command(part.command);
      if (idling && !this.idling) this.emit('heard', spokenParts(parts.slice(i)));
    });
  }

  private flushPending(session: Session): void {
    const pending = session.pending;
    if (!pending) return;
    session.pending = undefined;
    this.commit(pending.text, pending.fired, pending.opened, undefined);
  }

  /**
   * Acts on commands in the partial that can no longer change, without waiting
   * for the server to end the segment: in noise that can take many seconds.
   * Words before each command are kept first, as on a commit.
   */
  private early(session: Session, settled: boolean): void {
    const ready = settledCommands(session.partial, settled);
    if (ready <= session.fired) return;
    for (const part of partsAfter(parseSegment(session.partial), session.fired)) {
      if (session.fired === ready || session !== this.session) break;
      if ('command' in part) {
        session.fired++;
        const idling = this.idling;
        this.command(part.command);
        if (idling && !this.idling) session.opened = session.fired;
      } else {
        this.keep(part.text);
      }
    }
  }

  private command(command: Command): void {
    this.lastCommand = command;
    this.emit('command', command);
  }

  private repeatLast(): void {
    const now = Date.now();
    if (!this.running || !this.lastCommand || now - this.pressedAt < MEDIA_KEY_DEBOUNCE_MS) return;
    this.pressedAt = now;
    this.command(this.lastCommand);
  }

  private endSession(): void {
    const session = this.session;
    if (!session) return;
    this.session = null;
    clearTimeout(session.connectTimer);
    clearTimeout(session.stableTimer);
    this.flushPending(session);
    // Words received but never committed are still part of the visit, unless
    // (dropShort guard) they may be a lone guess repeated in the quiet.
    if (session.partial) {
      this.emit('partial', '');
      const text = partsAfter(parseSegment(session.partial), session.fired)
        .flatMap((part) => ('text' in part ? [part.text] : []))
        .join(' ');
      if (!this.guards.dropShort || trustUncommitted(text)) this.keep(text);
    }
    session.socket?.close();
    session.settle(false);
  }

  private lost(sentence?: string): void {
    this.endSession();
    if (!this.running) return;
    const run = this.run;
    this.outage = true;
    if (!this.announced && this.announceTimer === undefined) {
      const announce = () => {
        this.announceTimer = undefined;
        this.announced = true;
        this.emit('error', sentence ?? (this.everConnected ? SPOKEN.signalLost : SPOKEN.noSignal));
      };
      // A failed first connection is said at once: start() has just resolved false.
      if (this.everConnected) this.announceTimer = setTimeout(announce, QUIET_RECONNECT_MS);
      else announce();
    }
    if (run !== this.run) return;
    this.setStatus('reconnecting');
    const delay = RETRY_MS[Math.min(this.retries++, RETRY_MS.length - 1)];
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => void this.connect(), delay);
  }

  private tick(): void {
    const now = Date.now();
    if (now - this.audioAt > SILENT_MIC_MS) {
      void this.reopenMic();
      return;
    }
    const session = this.session;
    if (!session?.ready) return;
    // The phone never commits by hand: a commit that crosses the server's own
    // (under 0.3 s of new audio) gets `commit_throttled`, and the session closes.
    if (now - session.heardAt > SILENT_SERVER_MS) {
      this.lost();
      return;
    }
    if (session.pending && now - session.pending.at >= SCORES_WAIT_MS) this.flushPending(session);
    if (session.partial && now - session.partialAt >= SETTLE_MS) this.early(session, true);
  }

  private async reopenMic(): Promise<void> {
    if (this.openingMic) return;
    this.openingMic = true;
    const run = this.run;
    if (!this.micWarned) {
      this.micWarned = true;
      this.emit('error', SPOKEN.micFailed);
    }
    this.mic?.close();
    this.mic = null;
    this.env.unlock();
    try {
      const mic = await this.openMic(run);
      if (run === this.run) this.mic = mic;
      else mic.close();
    } catch (error) {
      console.warn('microphone:', error instanceof Error ? error.message : error);
    }
    if (run === this.run) {
      this.audioAt = Date.now();
      this.openingMic = false;
    }
  }

  private setStatus(status: VoiceStatus): void {
    if (status === this.status) return;
    this.status = status;
    this.emit('status', status);
  }
}

function describeMicError(error: unknown): string {
  const name = (error as { name?: string } | null)?.name;
  if (name === 'NotAllowedError') return SPOKEN.micBlocked;
  if (name === 'SecurityError') return SPOKEN.micInsecure;
  return SPOKEN.micFailed;
}

/** For logs: "gate on, confidence off, dropShort on". */
export const describeGuards = (guards: Readonly<Guards>): string =>
  (Object.keys(DEFAULT_GUARDS) as (keyof Guards)[])
    .map((name) => `${name} ${guards[name] ? 'on' : 'off'}`)
    .join(', ');

/** `{ gate: undefined }` means "the default", not "off". */
const defined = (guards: Partial<Guards>): Partial<Guards> =>
  Object.fromEntries(Object.entries(guards).filter(([, value]) => value !== undefined));

/** The parts from the `n`th command (counted from 1) on. */
function fromCommand(parts: readonly Part[], n: number): Part[] {
  let seen = 0;
  const at = parts.findIndex((part) => 'command' in part && ++seen === n);
  return at < 0 ? [] : parts.slice(at);
}

/** Parts as words, each command as it is said: "Dastak new house". */
const spokenParts = (parts: readonly Part[]): string =>
  parts
    .map((part) => ('text' in part ? part.text : ['Dastak', ...part.command.split('_').slice(1)].join(' ')))
    .join(' ');
