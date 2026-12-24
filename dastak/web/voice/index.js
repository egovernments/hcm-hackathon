import { DEFAULT_AUDIO, browserEnv } from './browser.js';
import { ElevenLabsVoiceEngine } from './elevenlabs.js';
export { DEFAULT_AUDIO, chosenVoice } from './browser.js';
export { DEFAULT_VOICE_NAME, VoiceChooser, pickVoice } from './voices.js';
export { DEFAULT_GUARDS, ElevenLabsVoiceEngine, SPOKEN, describeGuards, } from './elevenlabs.js';
export { VoiceEngine, } from './engine.js';
export { SOUNDS_OFF, SOUND_GAP_MS, TICK_EVERY_MS, TICK_FIRST_MS, Ticker, applySoundsParam, effectiveSounds, fetchSounds, phoneStore, readPhoneSounds, readSounds, soundMs, writePhoneSounds, } from './sounds.js';
export { ATTEMPTS, END_MS, START_MS, SpeechQueue, sayWatched } from './speaker.js';
export { DEFAULT_GATE, VoiceGate } from './gate.js';
export { findCommands, parseSegment, settledCommands, stripCommands } from './matcher.js';
export { StubVoiceEngine, STUB_SCRIPT } from './stub.js';
/** `guards` changes the defaults in DEFAULT_GUARDS, for testing (switches on the test page). */
export function createVoice(options = {}) {
    return new ElevenLabsVoiceEngine(browserEnv({ ...DEFAULT_AUDIO, ...options.audio }), options.guards);
}
