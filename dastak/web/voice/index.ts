import { DEFAULT_AUDIO, browserEnv, type AudioSettings } from './browser.js';
import { ElevenLabsVoiceEngine } from './elevenlabs.js';

export { DEFAULT_AUDIO, type AudioSettings } from './browser.js';
export { ElevenLabsVoiceEngine, SPOKEN, type VoiceEnv } from './elevenlabs.js';
export {
  VoiceEngine,
  type Command,
  type ToneKind,
  type VoiceEvents,
  type VoiceStatus,
} from './engine.js';
export { findCommands, parseSegment, settledCommands, stripCommands } from './matcher.js';
export { StubVoiceEngine, STUB_SCRIPT, type StubStep } from './stub.js';

export function createVoice(options: { audio?: Partial<AudioSettings> } = {}): ElevenLabsVoiceEngine {
  return new ElevenLabsVoiceEngine(browserEnv({ ...DEFAULT_AUDIO, ...options.audio }));
}
