import { DEFAULT_AUDIO, browserEnv } from './browser.js';
import { ElevenLabsVoiceEngine } from './elevenlabs.js';
export { DEFAULT_AUDIO } from './browser.js';
export { ElevenLabsVoiceEngine, SPOKEN } from './elevenlabs.js';
export { VoiceEngine, } from './engine.js';
export { DEFAULT_GATE, VoiceGate } from './gate.js';
export { findCommands, parseSegment, settledCommands, stripCommands } from './matcher.js';
export { StubVoiceEngine, STUB_SCRIPT } from './stub.js';
/** `gate: false` turns the voice gate off, for testing (`?gate=0` on the test page). */
export function createVoice(options = {}) {
    return new ElevenLabsVoiceEngine(browserEnv({ ...DEFAULT_AUDIO, ...options.audio }), {
        gate: options.gate,
    });
}
