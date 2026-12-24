import { DEFAULT_AUDIO, browserEnv, type AudioSettings } from './browser.js';
import { ElevenLabsVoiceEngine, type Guards } from './elevenlabs.js';

export { DEFAULT_AUDIO, chosenVoice, type AudioSettings } from './browser.js';
export { DEFAULT_VOICE_NAME, VoiceChooser, pickVoice } from './voices.js';
export {
  DEFAULT_GUARDS,
  ElevenLabsVoiceEngine,
  SPOKEN,
  describeGuards,
  type Guards,
  type VoiceEnv,
} from './elevenlabs.js';
export {
  VoiceEngine,
  type Command,
  type ToneKind,
  type SaidLine,
  type VoiceEvents,
  type VoiceStatus,
} from './engine.js';
export {
  SOUNDS_OFF,
  SOUND_GAP_MS,
  TICK_EVERY_MS,
  TICK_FIRST_MS,
  Ticker,
  applySoundsParam,
  effectiveSounds,
  fetchSounds,
  phoneStore,
  readPhoneSounds,
  readSounds,
  soundMs,
  writePhoneSounds,
  type PhoneSounds,
  type SoundKind,
  type SoundSettings,
} from './sounds.js';
export { ATTEMPTS, END_MS, START_MS, SpeechQueue, sayWatched, type Said, type Spoken } from './speaker.js';
export { DEFAULT_GATE, VoiceGate, type GateSettings } from './gate.js';
export { findCommands, parseSegment, settledCommands, stripCommands } from './matcher.js';
export { StubVoiceEngine, STUB_SCRIPT, type StubStep } from './stub.js';

/** `guards` changes the defaults in DEFAULT_GUARDS, for testing (switches on the test page). */
export function createVoice(
  options: { audio?: Partial<AudioSettings>; guards?: Partial<Guards> } = {},
): ElevenLabsVoiceEngine {
  return new ElevenLabsVoiceEngine(browserEnv({ ...DEFAULT_AUDIO, ...options.audio }), options.guards);
}
