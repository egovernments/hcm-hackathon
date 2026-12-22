import { VoiceEngine, type Command, type ToneKind, type VoiceStatus } from './engine.js';
import { findCommands, parseSegment, stripCommands } from './matcher.js';
import { SAMPLE_RATE, audioMessage, readMessage, scribeUrl } from './scribe.js';
import { SpeechQueue } from './speaker.js';

export interface Socket {
  send(data: string): void;
  close(): void;
}

export interface SocketHandlers {
  message(data: string): void;
  closed(): void;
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
  say(text: string): Promise<void>;
  hush(): void;
  tone(kind: ToneKind): void;
  onMediaKey(press: () => void): () => void;
  /** Called synchronously from start(), while the tap still counts as a gesture. */
  unlock(): void;
}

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
/** A session this old counts as recovered. */
export const STABLE_MS = 10_000;
export const SILENT_MIC_MS = 4000;
/** Commit a command ourselves if street noise stops the server noticing the pause. */
export const NUDGE_MS = 1200;
export const ECHO_TAIL_MS = 300;
export const MEDIA_KEY_DEBOUNCE_MS = 800;
const TICK_MS = 250;

interface Session {
  socket?: Socket;
  ready: boolean;
  heardAt: number;
  partial: string;
  partialAt: number;
  nudged: boolean;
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
  private retries = 0;
  private outage = false;
  private everConnected = false;
  private status: VoiceStatus = 'stopped';
  private speaking = false;
  private mutedUntil = 0;
  private lastCommand: Command | null = null;
  private pressedAt = -Infinity;
  private releaseMediaKey: (() => void) | undefined;

  constructor(private readonly env: VoiceEnv) {
    super();
    this.speaker = new SpeechQueue(
      (text) => env.say(text),
      () => env.hush(),
      (busy) => {
        this.speaking = busy;
        if (!busy) this.mutedUntil = Date.now() + ECHO_TAIL_MS;
      },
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
    this.endSession();
    this.mic?.close();
    this.mic = null;
    this.releaseMediaKey?.();
    this.speaker.clear();
    this.lastCommand = null;
    this.setStatus('stopped');
  }

  speak(text: string): Promise<void> {
    return this.speaker.speak(text);
  }

  playTone(kind: ToneKind): void {
    this.env.tone(kind);
  }

  private async begin(run: number): Promise<boolean> {
    this.env.unlock();
    this.retries = 0;
    this.outage = false;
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
    session.socket?.send(audioMessage(muted ? new Int16Array(pcm.length) : pcm));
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
        nudged: false,
        settle: resolve,
      };
      this.session = session;
      const fail = () => {
        if (this.session === session) this.lost();
      };
      session.connectTimer = setTimeout(fail, CONNECT_TIMEOUT_MS);
      try {
        session.socket = this.env.openSocket(scribeUrl(access.token, access.keyTerms), {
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
      clearTimeout(session.connectTimer);
      session.stableTimer = setTimeout(() => {
        this.retries = 0;
        this.outage = false;
      }, STABLE_MS);
      this.setStatus('listening');
      session.settle(true);
    } else if (event.type === 'partial') {
      // Keepalives repeat the last partial; only new words count as a change.
      if (event.text === session.partial) return;
      session.partial = event.text;
      session.partialAt = Date.now();
      session.nudged = false;
      this.emit('partial', event.text);
    } else if (event.type === 'committed') {
      session.partial = '';
      this.emit('partial', '');
      this.commit(event.text);
    } else if (event.type === 'failed') {
      console.warn('speech service:', event.reason);
      this.lost();
    }
  }

  private commit(segment: string): void {
    if (!segment.trim()) return;
    this.emit('heard', segment);
    for (const part of parseSegment(segment)) {
      if ('command' in part) this.command(part.command);
      else this.keep(part.text);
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
    // Words received but never committed are still part of the visit.
    if (session.partial) {
      this.emit('partial', '');
      this.keep(stripCommands(session.partial));
    }
    session.socket?.close();
    session.settle(false);
  }

  private lost(sentence?: string): void {
    this.endSession();
    if (!this.running) return;
    const run = this.run;
    if (!this.outage) {
      this.outage = true;
      this.emit('error', sentence ?? (this.everConnected ? SPOKEN.signalLost : SPOKEN.noSignal));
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
    if (now - session.heardAt > SILENT_SERVER_MS) {
      this.lost();
      return;
    }
    if (
      session.partial &&
      !session.nudged &&
      now - session.partialAt >= NUDGE_MS &&
      findCommands(session.partial).length > 0
    ) {
      session.nudged = true;
      session.socket?.send(audioMessage(new Int16Array(SAMPLE_RATE / 10), true));
    }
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
