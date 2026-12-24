/**
 * Which of the phone's voices speaks the lines. The language comes from the
 * tenant config (`speechVoice.lang`, served by `GET /api/voice/config`).
 */

/** Used until the server has answered, so an early line is not said in another accent. */
export const FALLBACK_LANG = 'en-IN';

/** How long to wait for a phone that lists its voices late (Android). */
export const VOICES_WAIT_MS = 3000;

export interface VoiceInfo {
  name: string;
  lang: string;
  localService: boolean;
}

export interface VoiceList<V extends VoiceInfo> {
  getVoices(): V[];
  addEventListener(type: 'voiceschanged', listener: () => void): void;
  removeEventListener(type: 'voiceschanged', listener: () => void): void;
}

/** Android writes `en_IN` where others write `en-IN`. */
const normalise = (tag: string) => tag.replace(/_/g, '-').toLowerCase();

/**
 * The best voice for `lang`: one tagged exactly so, else one like it (a longer
 * tag such as `en-IN-x-ene`, or the tag in its name). Offline voices first
 * within each. Nothing when there is none: the phone's default voice speaks.
 */
export function pickVoice<V extends VoiceInfo>(voices: readonly V[], lang: string): V | undefined {
  const wanted = normalise(lang);
  const inName = new RegExp(`(^|[^a-z])${wanted}($|[^a-z])`);
  const exact = voices.filter((voice) => normalise(voice.lang) === wanted);
  const alike = voices.filter(
    (voice) =>
      normalise(voice.lang).startsWith(`${wanted}-`) || inName.test(normalise(voice.name)),
  );
  const found = exact.length ? exact : alike;
  return found.find((voice) => voice.localService) ?? found[0];
}

/**
 * The tenant's speech language: `null` when it sets none, nothing when the
 * server could not be asked.
 */
export async function fetchSpeechLang(get: typeof fetch): Promise<string | null | undefined> {
  try {
    const response = await get('/api/voice/config', { signal: AbortSignal.timeout(8000) });
    if (!response.ok) return undefined;
    const { lang } = (await response.json()) as { lang?: unknown };
    return typeof lang === 'string' && lang ? lang : null;
  } catch {
    return undefined;
  }
}

/** The phone's voices, waiting for `voiceschanged` if it has not listed them yet. */
export function loadedVoices<V extends VoiceInfo>(
  synth: VoiceList<V>,
  waitMs = VOICES_WAIT_MS,
): Promise<V[]> {
  const now = synth.getVoices();
  if (now.length) return Promise.resolve(now);
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      synth.removeEventListener('voiceschanged', done);
      resolve(synth.getVoices());
    };
    // Some phones never send the event: look once more after the wait.
    const timer = setTimeout(done, waitMs);
    synth.addEventListener('voiceschanged', done);
  });
}

/** One line for the test page: which voice the phone will use. */
export function describeChoice(voices: readonly VoiceInfo[], lang: string | null): string {
  if (!lang) return 'phone default (no speechVoice in the tenant config)';
  const voice = pickVoice(voices, lang);
  if (voice) {
    return `${voice.name} (${voice.lang}, ${voice.localService ? 'offline' : 'needs network'})`;
  }
  return voices.length
    ? `phone default (no ${lang} voice installed)`
    : `phone default (the phone listed no voices; asked for ${lang})`;
}
