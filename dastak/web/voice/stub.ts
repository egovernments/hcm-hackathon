import { VoiceEngine, type Command, type ToneKind } from './engine.js';
import type { SoundKind } from './sounds.js';

export type StubStep = { command: Command } | { say: string };

/** Script H1 from specs/smc-scenarios.md, as the engine would report it. */
export const STUB_SCRIPT: readonly StubStep[] = [
  { command: 'dastak' },
  { say: 'Namaste, I am here for the malaria prevention campaign. Who lives here?' },
  { say: 'Suresh, my wife Lakshmi, and our son Arjun. He is 18 months.' },
  { say: 'Is Arjun well today? Any fever?' },
  { say: 'No, he is fine.' },
  { say: 'Seek care for any fever. Do not share medicines. Keep the blister pack.' },
  { command: 'dastak_done' },
  { command: 'dastak_confirm' },
];

export interface StubOptions {
  everyMs?: number;
  script?: readonly StubStep[];
  loop?: boolean;
  /** How long each line takes to say. Default 0. */
  speakMs?: number;
}

/** No microphone, no network, no permissions: for building the visit flow on a desk. */
export class StubVoiceEngine extends VoiceEngine {
  /** What would have been said and played, for assertions. */
  readonly spoken: string[] = [];
  readonly tones: ToneKind[] = [];
  /** Lines said and sounds cued, in the order they played: `say:<line>`, `sound:<kind>`. */
  readonly timeline: string[] = [];
  /** True between startTicking() and whatever ends it. */
  ticking = false;
  /** How many times ticking was started from off, for assertions. */
  tickStarts = 0;
  private timer: ReturnType<typeof setInterval> | undefined;
  private next = 0;
  private speaking = Promise.resolve();
  private busy = 0;
  /** Bumped by hush(), so the lines queued before it are dropped. */
  private generation = 0;
  /** How many times hush() was called, for assertions. */
  hushes = 0;

  constructor(private readonly options: StubOptions = {}) {
    super();
  }

  async start(): Promise<boolean> {
    if (this.timer !== undefined) return true;
    this.next = 0;
    this.clearTranscript();
    this.timer = setInterval(() => this.tick(), this.options.everyMs ?? 1500);
    this.emit('status', 'listening');
    return true;
  }

  stop(): void {
    if (this.timer === undefined) return;
    clearInterval(this.timer);
    this.timer = undefined;
    this.emit('status', 'stopped');
  }

  speak(text: string): Promise<void> {
    // Like the real engine: a line ends the tick.
    this.ticking = false;
    const generation = this.generation;
    const ms = this.options.speakMs ?? 0;
    this.busy++;
    this.speaking = this.speaking.then(async () => {
      if (ms && generation === this.generation) await new Promise((resolve) => setTimeout(resolve, ms));
      this.busy--;
      // Cut off or dropped by hush(): never said.
      if (generation !== this.generation) return;
      this.spoken.push(text);
      this.timeline.push(`say:${text}`);
      this.emit('said', { text, heard: true });
    });
    return this.speaking;
  }

  hush(): void {
    this.generation++;
    this.hushes++;
    this.ticking = false;
  }

  playTone(kind: ToneKind): void {
    this.tones.push(kind);
  }

  cue(kind: SoundKind): Promise<void> {
    this.ticking = false;
    const generation = this.generation;
    this.speaking = this.speaking.then(() => {
      if (generation === this.generation) this.timeline.push(`sound:${kind}`);
    });
    return this.speaking;
  }

  startTicking(): void {
    if (!this.ticking) this.tickStarts++;
    this.ticking = true;
  }

  stopTicking(): void {
    this.ticking = false;
  }

  private tick(): void {
    // Like the real engine, hear nothing while the phone is talking.
    if (this.busy > 0) return;
    const script = this.options.script ?? STUB_SCRIPT;
    if (this.next >= script.length) {
      if (!this.options.loop) return;
      this.next = 0;
    }
    const step = script[this.next++];
    if (!step) return;
    if ('command' in step) {
      this.emit('command', step.command);
    } else {
      this.emit('heard', step.say);
      this.keep(step.say);
    }
  }
}
