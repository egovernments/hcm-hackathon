import type { SoundKind } from './sounds.js';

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
  /** The phone voice that spoke it, when known (#455). For the test log. */
  voice?: string;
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
  /**
   * A committed segment exactly as recognised, command words included. For
   * testing. Not sent while idling; the segment that ends it is sent from its "Dastak".
   */
  heard: string;
  status: VoiceStatus;
  /** After each message passed to speak(), unless stop() dropped it. */
  said: SaidLine;
}

type Listener<K extends keyof VoiceEvents> = (value: VoiceEvents[K]) => void;

export abstract class VoiceEngine {
  private readonly listeners: { [K in keyof VoiceEvents]?: Set<Listener<K>> } = {};
  private kept: string[] = [];
  private closed = false;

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

  /**
   * Call between visits. The mic and the line stay open, but nothing heard is
   * kept or reported: no transcript, partial or heard, and no command but a
   * bare "dastak". That "dastak" ends idling with an empty transcript, so words
   * after it in the same segment start the new visit and words before it are lost.
   */
  idle(): void {
    this.closed = true;
    this.kept = [];
  }

  /** True between idle() and the next "dastak". */
  get idling(): boolean {
    return this.closed;
  }

  protected keep(text: string): void {
    if (this.closed) return;
    const trimmed = text.trim();
    if (!trimmed) return;
    this.kept.push(trimmed);
    this.emit('transcript', this.transcript);
  }

  protected emit<K extends keyof VoiceEvents>(name: K, value: VoiceEvents[K]): void {
    if (this.closed) {
      if (name === 'transcript' || name === 'partial' || name === 'heard') return;
      if (name === 'command') {
        if (value !== 'dastak') return;
        this.closed = false;
        this.kept = [];
      }
    }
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
  /**
   * Stop talking now and drop every line queued. Their promises still resolve,
   * and no `said` is sent for them. Lines passed to speak() afterwards are said.
   */
  abstract hush(): void;
  abstract playTone(kind: ToneKind): void;
  /**
   * A sound (#445), queued with the lines: it waits for the line before it to
   * end, and the next line waits for it to end plus a short gap. Stops the tick.
   */
  abstract cue(kind: SoundKind): Promise<void>;
  /**
   * The processing tick: from 1 s on, every 1.5 s, never while a line or sound
   * plays. Any line queued with speak(), a cue, hush() or stop() ends it.
   */
  abstract startTicking(): void;
  abstract stopTicking(): void;
}
