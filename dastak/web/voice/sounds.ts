/**
 * Short sounds in the earphone (#445), made in code with Web Audio: no files.
 *
 * - `processing`: a soft tick while the visit is checked or saved.
 * - `saved`: a rising chime before "Saved".
 * - `failed`: a falling low buzz before any spoken failure.
 *
 * Android pauses speech when other audio plays over it (#232), so a sound is
 * never played while a line is being said, and a line waits SOUND_GAP_MS after
 * a sound has ended. The campaign turns them on (`sounds` in the tenant
 * config); a phone can turn them off for itself (`?sounds=off`).
 */

export type SoundKind = 'processing' | 'saved' | 'failed';

export interface SoundSettings {
  enabled: boolean;
  processing: boolean;
  saved: boolean;
  failed: boolean;
}

/** Today's behaviour: spoken lines only. */
export const SOUNDS_OFF: Readonly<SoundSettings> = Object.freeze({
  enabled: false,
  processing: false,
  saved: false,
  failed: false,
});

/** The first tick, once a wait has lasted this long. */
export const TICK_FIRST_MS = 1000;
export const TICK_EVERY_MS = 1500;
/** Quiet kept between a sound and a line, either way round. */
export const SOUND_GAP_MS = 250;

/** One note: pitch, length in seconds. */
type Note = readonly [hz: number, seconds: number];

interface Shape {
  wave: OscillatorType;
  /** Peak gain. The tones in browser.ts use 0.4; these are softer. */
  gain: number;
  notes: readonly Note[];
}

export const SOUND_SHAPES: Readonly<Record<SoundKind, Shape>> = {
  processing: { wave: 'sine', gain: 0.06, notes: [[1400, 0.035]] },
  // C5 then G5, rising and gentle: different from the quick, higher visit-open tone.
  saved: { wave: 'sine', gain: 0.15, notes: [[523, 0.14], [784, 0.24]] },
  // Square waves sound buzzy; low and falling. Not the #232 "unheard" tone (sine, 440 then 330).
  failed: { wave: 'square', gain: 0.05, notes: [[196, 0.16], [147, 0.26]] },
};

/** Seconds of quiet between two notes of one sound. */
export const NOTE_GAP_S = 0.02;

/** How long a sound lasts, in milliseconds. */
export function soundMs(kind: SoundKind): number {
  const seconds = SOUND_SHAPES[kind].notes.reduce((sum, [, s]) => sum + s + NOTE_GAP_S, 0);
  return Math.ceil(seconds * 1000);
}

/** The campaign's switches, as the server sends them. Anything unexpected is off. */
export function readSounds(value: unknown): SoundSettings {
  const given = (value ?? {}) as Partial<Record<keyof SoundSettings, unknown>>;
  if (given.enabled !== true) return { ...SOUNDS_OFF };
  return {
    enabled: true,
    processing: given.processing !== false,
    saved: given.saved !== false,
    failed: given.failed !== false,
  };
}

/** The campaign's switches; nothing when the server could not be asked. */
export async function fetchSounds(get: typeof fetch): Promise<SoundSettings | undefined> {
  try {
    const response = await get('/api/voice/config', { signal: AbortSignal.timeout(8000) });
    if (!response.ok) return undefined;
    const { sounds } = (await response.json()) as { sounds?: unknown };
    return readSounds(sounds);
  } catch {
    return undefined;
  }
}

/** This phone's own choice: `null` follows the campaign. */
export type PhoneSounds = 'on' | 'off' | null;

export const PHONE_SOUNDS_KEY = 'dastak.sounds';

type Store = Pick<Storage, 'getItem' | 'setItem'>;

/** The phone's storage, or nothing where the browser refuses it. */
export function phoneStore(): Store | undefined {
  try {
    return globalThis.localStorage ?? undefined;
  } catch {
    return undefined;
  }
}

export function readPhoneSounds(store: Store | undefined): PhoneSounds {
  try {
    const value = store?.getItem(PHONE_SOUNDS_KEY);
    return value === 'on' || value === 'off' ? value : null;
  } catch {
    return null;
  }
}

/** False when the phone would not keep it. */
export function writePhoneSounds(store: Store | undefined, value: 'on' | 'off'): boolean {
  try {
    if (!store) return false;
    store.setItem(PHONE_SOUNDS_KEY, value);
    return true;
  } catch {
    return false;
  }
}

/**
 * `?sounds=off` or `?sounds=on` on the page link: kept on the phone. Returns
 * the phone's choice afterwards (this one, even if the phone could not keep it).
 */
export function applySoundsParam(search: string, store: Store | undefined): PhoneSounds {
  const asked = new URLSearchParams(search).get('sounds')?.trim().toLowerCase();
  if (asked === 'on' || asked === 'off') {
    writePhoneSounds(store, asked);
    return asked;
  }
  return readPhoneSounds(store);
}

/** What this phone plays: nothing unless the campaign allows it and the phone has not turned it off. */
export function effectiveSounds(campaign: SoundSettings, phone: PhoneSounds): SoundSettings {
  const on = campaign.enabled && phone !== 'off';
  return {
    enabled: on,
    processing: on && campaign.processing,
    saved: on && campaign.saved,
    failed: on && campaign.failed,
  };
}

/**
 * The processing tick: first after TICK_FIRST_MS, then every TICK_EVERY_MS,
 * until stopped. A tick that falls while `busy()` (a line or sound playing, or
 * just ended) is skipped, not delayed.
 */
export class Ticker {
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly play: () => void,
    private readonly busy: () => boolean,
  ) {}

  get ticking(): boolean {
    return this.timer !== undefined;
  }

  /** Does nothing while already ticking, so a repeat does not push the first tick back. */
  start(): void {
    if (this.timer !== undefined) return;
    this.timer = setTimeout(() => this.fire(), TICK_FIRST_MS);
  }

  stop(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  private fire(): void {
    this.timer = setTimeout(() => this.fire(), TICK_EVERY_MS);
    if (this.busy()) return;
    try {
      this.play();
    } catch (error) {
      console.error('tick failed:', error instanceof Error ? error.name : 'thrown');
    }
  }
}
