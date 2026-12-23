/**
 * A voice gate: microphone blocks that are only room noise are replaced by
 * true silence before they leave the phone. With auto gain on, a quiet room
 * arrives as loud hiss, and the recogniser guesses words in it.
 *
 * The noise floor is the quietest block of the last few seconds: a room that
 * gets louder is learnt within that time, and speech, which always has short
 * gaps, does not raise it. Each block is sent one block late, so the quiet
 * start of a word is kept, and the gate stays open a little after the last
 * loud block, so word endings are kept.
 */

export interface GateSettings {
  /** How far above the noise floor a block must be to count as voice. 3 is about 10 dB. */
  ratio: number;
  /** Below this RMS (16-bit) a block is never voice, however quiet the room. */
  minimum: number;
  /** Blocks kept open after the last loud one. */
  hold: number;
  /** How many recent blocks the floor is the quietest of. */
  window: number;
}

/** Blocks are 100 ms, so: hold 600 ms, floor over the last 3 s. */
export const DEFAULT_GATE: GateSettings = { ratio: 3, minimum: 60, hold: 6, window: 30 };

const LEARN_BLOCKS = 5;

export function rms(pcm: Int16Array): number {
  let sum = 0;
  for (const sample of pcm) sum += sample * sample;
  return pcm.length ? Math.sqrt(sum / pcm.length) : 0;
}

export class VoiceGate {
  private levels: number[] = [];
  private waiting: { pcm: Int16Array; loud: boolean } | null = null;
  private open = 0;

  constructor(private readonly settings: GateSettings = DEFAULT_GATE) {}

  /** Takes the newest block; returns the one before it, silenced if nobody was speaking. */
  push(pcm: Int16Array): Int16Array {
    const level = rms(pcm);
    this.levels.push(level);
    if (this.levels.length > this.settings.window) this.levels.shift();
    const floor = Math.min(...this.levels);
    // Half a second of the room is needed before anything counts as louder than it.
    const learnt = this.levels.length >= LEARN_BLOCKS;
    const loud = learnt && level > Math.max(floor * this.settings.ratio, this.settings.minimum);

    const previous = this.waiting;
    this.waiting = { pcm, loud };
    if (!previous) return new Int16Array(pcm.length);
    if (previous.loud) this.open = this.settings.hold;
    else if (this.open > 0) this.open--;
    const voiced = loud || previous.loud || this.open > 0;
    return voiced ? previous.pcm : new Int16Array(previous.pcm.length);
  }

  /** Forget the block in hand, as when the phone speaks over the microphone. */
  reset(): void {
    this.waiting = null;
    this.open = 0;
  }
}
