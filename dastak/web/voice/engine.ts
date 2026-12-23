/** Same strings as `Command` in contracts/index.ts; contract-check.ts keeps them equal. */
export type Command =
  | 'dastak'
  | 'dastak_done'
  | 'dastak_revisit'
  | 'dastak_new_house'
  | 'dastak_skip'
  | 'dastak_confirm'
  | 'dastak_cancel';

/** `unheard`: a line could not be spoken; it is on the screen. Played by the engine itself. */
export type ToneKind = 'start' | 'briefing_done' | 'saved' | 'unheard';

/** One message, once the phone has tried to say it. */
export interface SaidLine {
  text: string;
  /** False when the phone could not speak it, even after a retry. */
  heard: boolean;
}

export type VoiceStatus = 'connecting' | 'listening' | 'reconnecting' | 'stopped';

export interface VoiceEvents {
  command: Command;
  /** Everything kept since start() or clearTranscript(), command words removed. */
  transcript: string;
  /** A short sentence for the earphone. The engine does not speak it itself. */
  error: string;
  /** Words not yet committed. For display only. */
  partial: string;
  /** A committed segment exactly as recognised, command words included. For testing. */
  heard: string;
  status: VoiceStatus;
  /** After each message passed to speak(), unless stop() dropped it. */
  said: SaidLine;
}

type Listener<K extends keyof VoiceEvents> = (value: VoiceEvents[K]) => void;

export abstract class VoiceEngine {
  private readonly listeners: { [K in keyof VoiceEvents]?: Set<Listener<K>> } = {};
  private kept: string[] = [];

  /** Returns a function that removes the listener. */
  on<K extends keyof VoiceEvents>(name: K, listener: Listener<K>): () => void {
    const set = (this.listeners[name] ??= new Set() as never) as Set<Listener<K>>;
    set.add(listener);
    return () => void set.delete(listener);
  }

  get transcript(): string {
    return this.kept.join(' ');
  }

  /** Call at the start of a visit. */
  clearTranscript(): void {
    this.kept = [];
  }

  protected keep(text: string): void {
    const trimmed = text.trim();
    if (!trimmed) return;
    this.kept.push(trimmed);
    this.emit('transcript', this.transcript);
  }

  protected emit<K extends keyof VoiceEvents>(name: K, value: VoiceEvents[K]): void {
    for (const listener of (this.listeners[name] as Set<Listener<K>> | undefined) ?? []) {
      // One broken listener must not stop the ears.
      try {
        listener(value);
      } catch (error) {
        console.error(`voice "${name}" listener failed:`, error);
      }
    }
  }

  /** Call from a tap. Resolves true once listening; false means see the `error` event. */
  abstract start(): Promise<boolean>;
  abstract stop(): void;
  /** Queued behind anything already being said. Never rejects. */
  abstract speak(text: string): Promise<void>;
  abstract playTone(kind: ToneKind): void;
}
