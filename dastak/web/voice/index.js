import { DEFAULT_AUDIO, browserEnv } from './browser.js';
import { ElevenLabsVoiceEngine } from './elevenlabs.js';
export { DEFAULT_AUDIO } from './browser.js';
export { ElevenLabsVoiceEngine, SPOKEN } from './elevenlabs.js';
export { VoiceEngine, } from './engine.js';
export { findCommands, parseSegment, settledCommands, stripCommands } from './matcher.js';
export { StubVoiceEngine, STUB_SCRIPT } from './stub.js';
export function createVoice(options = {}) {
    return new ElevenLabsVoiceEngine(browserEnv({ ...DEFAULT_AUDIO, ...options.audio }));
}
