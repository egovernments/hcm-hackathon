/** What became of one message. */
export type Spoken = 'spoken' | 'failed' | 'hushed';

/**
 * One thing said at a time, in the order asked. `onBusy` brackets the whole
 * queue so the microphone is not unmuted between two messages. `onSaid` hears
 * how each message went, unless it was dropped by `clear()`.
 */
export class SpeechQueue {
  private tail = Promise.resolve();
  private waiting = 0;
  private generation = 0;

  constructor(
    private readonly say: (text: string) => Promise<Spoken | void>,
    private readonly cancel: () => void,
    private readonly onBusy: (busy: boolean) => void,
    private readonly onSaid: (text: string, spoken: Spoken) => void = () => {},
  ) {}

  speak(text: string): Promise<void> {
    if (!text.trim()) return this.tail;
    const generation = this.generation;
    if (this.waiting++ === 0) this.onBusy(true);
    this.tail = this.tail.then(async () => {
      if (generation === this.generation) {
        let spoken: Spoken;
        try {
          spoken = (await this.say(text)) ?? 'spoken';
        } catch (error) {
          // A message that cannot be said must not block the ones behind it.
          console.error('speech failed:', error);
          spoken = 'failed';
        }
        if (generation === this.generation) this.onSaid(text, spoken);
      }
      if (--this.waiting === 0) this.onBusy(false);
    });
    return this.tail;
  }

  /** Stop talking and drop what is queued. Their promises still resolve. */
  clear(): void {
    this.generation++;
    if (this.waiting > 0) this.cancel();
  }
}

/** An utterance that has not started by then is stuck. */
export const START_MS = 2000;
/** An utterance that has not ended by then is stuck (longer for a very long sentence). */
export const END_MS = 15_000;
/** Milliseconds allowed per character, for sentences too long for END_MS. */
export const MS_PER_CHAR = 90;
/** Tries per sentence before giving up on it. */
export const ATTEMPTS = 2;

export interface UtteranceEvents {
  start(): void;
  end(): void;
  /** `code` is the browser's error code, such as `interrupted` or `synthesis-failed`. */
  error(code: string): void;
}

/** The phone's speech output, one utterance at a time. Faked in the tests. */
export interface Synth {
  /** Drop whatever is being said or queued, and undo a pause. Called before every utterance. */
  reset(): void;
  /** Start saying `sentence`. `attempt` counts from 1. Any event may never come. */
  utter(sentence: string, attempt: number, events: UtteranceEvents): void;
  /** Stop listening to the current utterance's events. */
  detach(): void;
}

export interface Attempted {
  spoken: Spoken;
  /** What went wrong with each failed try: `no-start`, `no-end` or `error:<code>`. No text. */
  problems: string[];
}

/**
 * Says one sentence, watching it. Before each try the synth is reset (cancel,
 * resume). A try that does not start within START_MS, or end within END_MS,
 * or reports an error, is cancelled and tried again, up to ATTEMPTS times.
 * `hushed` is checked between tries, so a deliberate stop is never retried.
 */
export async function sayWatched(
  synth: Synth,
  sentence: string,
  hushed: () => boolean,
): Promise<Attempted> {
  const problems: string[] = [];
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    if (hushed()) return { spoken: 'hushed', problems };
    const problem = await tryOnce(synth, sentence, attempt);
    if (hushed()) return { spoken: 'hushed', problems };
    if (!problem) return { spoken: 'spoken', problems };
    problems.push(problem);
  }
  synth.reset();
  return { spoken: 'failed', problems };
}

/** Resolves with nothing once spoken, or with what went wrong. */
function tryOnce(synth: Synth, sentence: string, attempt: number): Promise<string | undefined> {
  return new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let settled = false;
    const finish = (problem?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      synth.detach();
      if (problem) synth.reset();
      resolve(problem);
    };
    const endMs = Math.max(END_MS, sentence.length * MS_PER_CHAR);
    synth.reset();
    timer = setTimeout(() => finish('no-start'), START_MS);
    try {
      synth.utter(sentence, attempt, {
        start() {
          if (settled) return;
          clearTimeout(timer);
          timer = setTimeout(() => finish('no-end'), endMs);
        },
        end: () => finish(),
        error: (code) => finish(`error:${code || 'unknown'}`),
      });
    } catch (error) {
      finish(`error:${error instanceof Error ? error.name : 'thrown'}`);
    }
  });
}
