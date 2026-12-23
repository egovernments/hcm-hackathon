import { VoiceEngine, type Command, type ToneKind } from './engine.js';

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
}

/** No microphone, no network, no permissions: for building the visit flow on a desk. */
export class StubVoiceEngine extends VoiceEngine {
  /** What would have been said and played, for assertions. */
  readonly spoken: string[] = [];
  readonly tones: ToneKind[] = [];
  private timer: ReturnType<typeof setInterval> | undefined;
  private next = 0;
  private speaking = Promise.resolve();
  private busy = 0;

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
    this.busy++;
    this.speaking = this.speaking.then(() => {
      this.spoken.push(text);
      this.busy--;
      this.emit('said', { text, heard: true });
    });
    return this.speaking;
  }

  playTone(kind: ToneKind): void {
    this.tones.push(kind);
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
