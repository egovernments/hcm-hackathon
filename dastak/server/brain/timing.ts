/**
 * Where one round's wait goes: image prep, the Claude call, rule code.
 *
 * Numbers only - milliseconds, token counts, the model id, the attempt count.
 * Nothing here can carry a transcript, a name or a frame, so a sink may print
 * it. Nothing is recorded unless a sink is set; the eval sets one.
 */

/** Filled by the model call itself; a faked call in a test leaves it empty. */
export interface CallMeter {
  model?: string;
  /** Request sent -> first content of any kind (thinking included). */
  firstTokenMs?: number;
  /** Request sent -> first character of the JSON answer. */
  firstTextMs?: number;
  inputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  outputTokens?: number;
}

export interface RoundTiming {
  /** Which engine this call was: "thorough" or "fast". */
  engine: string;
  round: number;
  frames: number;
  /** Sampling and downscaling the frames (plus building the user text). */
  imagePrepMs: number;
  /** All attempts of the Claude call, request sent -> full reply. */
  callMs: number;
  /** Validation, merge and gap rules on the reply. */
  rulesMs: number;
  totalMs: number;
  attempts: number;
  /** The last attempt's meter. */
  call: CallMeter;
}

export type TimingSink = (timing: RoundTiming) => void;

let sink: TimingSink | undefined;

/** Set (or clear) the one listener. Returns the previous one, for tests. */
export function setTimingSink(next: TimingSink | undefined): TimingSink | undefined {
  const previous = sink;
  sink = next;
  return previous;
}

export function reportTiming(timing: RoundTiming): void {
  sink?.(timing);
}
