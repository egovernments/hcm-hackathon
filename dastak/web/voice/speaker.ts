/** What became of one message. */
export type Spoken = 'spoken' | 'failed' | 'hushed';

/** How a message went, and the voice that spoke it, for the test log (#455). */
export interface Said {
  spoken: Spoken;
  /** The phone voice's name; several joined by ", " when sentences differed. */
  voice?: string;
}

/**
 * One thing said at a time, in the order asked. `onBusy` brackets the whole
 * queue so the microphone is not unmuted between two messages. `onSaid` hears
 * how each message went, unless it was dropped by `clear()`. Sounds (`play`)
 * take their turn in the same queue, so a sound never plays over a line.
 * Before each item the queue waits `quietMs()` (the rest of a sound and its
 * gap, #445), then checks again that it was not dropped meanwhile.
 */
export class SpeechQueue {
  private tail = Promise.resolve();
  private waiting = 0;
  private generation = 0;

  constructor(
    private readonly say: (text: string) => Promise<Spoken | Said | void>,
    private readonly cancel: () => void,
    private readonly onBusy: (busy: boolean) => void,
    private readonly onSaid: (text: string, spoken: Spoken, voice?: string) => void = () => {},
    private readonly quietMs: () => number = () => 0,
  ) {}

  speak(text: string): Promise<void> {
    if (!text.trim()) return this.tail;
    return this.enqueue(async (live) => {
      let said: Said;
      try {
        const answer = (await this.say(text)) ?? 'spoken';
        said = typeof answer === 'string' ? { spoken: answer } : answer;
      } catch (error) {
        // A message that cannot be said must not block the ones behind it.
        console.error('speech failed:', error);
        said = { spoken: 'failed' };
      }
      if (live()) this.onSaid(text, said.spoken, said.voice);
    });
  }

  /** A sound, in turn with the lines. `sound` resolves once it has finished playing. */
  play(sound: () => Promise<void>): Promise<void> {
    return this.enqueue(async () => {
      try {
        await sound();
      } catch (error) {
        console.error('sound failed:', error instanceof Error ? error.name : 'thrown');
      }
    });
  }

  /** Stop talking and drop what is queued. Their promises still resolve. */
  clear(): void {
    this.generation++;
    if (this.waiting > 0) this.cancel();
  }

  private enqueue(item: (live: () => boolean) => Promise<void>): Promise<void> {
    const generation = this.generation;
    const live = () => generation === this.generation;
    if (this.waiting++ === 0) this.onBusy(true);
    this.tail = this.tail.then(async () => {
      if (live()) {
        const ms = this.quietMs();
        if (ms > 0) await new Promise((resolve) => setTimeout(resolve, ms));
      }
      if (live()) await item(live);
      if (--this.waiting === 0) this.onBusy(false);
    });
    return this.tail;
  }
}

/** An utterance that has not started by then is stuck. */
export const START_MS = 2000;
/** An utterance that has not ended by then is stuck (longer for a very long sentence). */
export const END_MS = 15_000;
/** Milliseconds allowed per character, for sentences too long for END_MS. */
export const MS_PER_CHAR = 90;
/** Tries per sentence before giving up on it, unless the caller allows more (#455). */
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
 * or reports an error, is cancelled and tried again, up to `attempts` times.
 * `hushed` is checked between tries, so a deliberate stop is never retried.
 */
export async function sayWatched(
  synth: Synth,
  sentence: string,
  hushed: () => boolean,
  attempts = ATTEMPTS,
): Promise<Attempted> {
  const problems: string[] = [];
  for (let attempt = 1; attempt <= attempts; attempt++) {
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
