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
export { DEFAULT_GATE, VoiceGate, type GateSettings } from './gate.js';
export { findCommands, parseSegment, settledCommands, stripCommands } from './matcher.js';
export { StubVoiceEngine, STUB_SCRIPT, type StubStep } from './stub.js';

/** `gate: false` turns the voice gate off, for testing (`?gate=0` on the test page). */
export function createVoice(
  options: { audio?: Partial<AudioSettings>; gate?: boolean } = {},
): ElevenLabsVoiceEngine {
  return new ElevenLabsVoiceEngine(browserEnv({ ...DEFAULT_AUDIO, ...options.audio }), {
    gate: options.gate,
  });
}
