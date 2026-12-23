import { VoiceEngine } from './engine.js';
/** Script H1 from specs/smc-scenarios.md, as the engine would report it. */
export const STUB_SCRIPT = [
    { command: 'dastak' },
    { say: 'Namaste, I am here for the malaria prevention campaign. Who lives here?' },
    { say: 'Suresh, my wife Lakshmi, and our son Arjun. He is 18 months.' },
    { say: 'Is Arjun well today? Any fever?' },
    { say: 'No, he is fine.' },
    { say: 'Seek care for any fever. Do not share medicines. Keep the blister pack.' },
    { command: 'dastak_done' },
    { command: 'dastak_confirm' },
];
/** No microphone, no network, no permissions: for building the visit flow on a desk. */
export class StubVoiceEngine extends VoiceEngine {
    options;
    /** What would have been said and played, for assertions. */
    spoken = [];
    tones = [];
    timer;
    next = 0;
    speaking = Promise.resolve();
    busy = 0;
    constructor(options = {}) {
        super();
        this.options = options;
    }
    async start() {
        if (this.timer !== undefined)
            return true;
        this.next = 0;
        this.clearTranscript();
        this.timer = setInterval(() => this.tick(), this.options.everyMs ?? 1500);
        this.emit('status', 'listening');
        return true;
    }
    stop() {
        if (this.timer === undefined)
            return;
        clearInterval(this.timer);
        this.timer = undefined;
        this.emit('status', 'stopped');
    }
    speak(text) {
        this.busy++;
        this.speaking = this.speaking.then(() => {
            this.spoken.push(text);
            this.busy--;
            this.emit('said', { text, heard: true });
        });
        return this.speaking;
    }
    playTone(kind) {
        this.tones.push(kind);
    }
    tick() {
        // Like the real engine, hear nothing while the phone is talking.
        if (this.busy > 0)
            return;
        const script = this.options.script ?? STUB_SCRIPT;
        if (this.next >= script.length) {
            if (!this.options.loop)
                return;
            this.next = 0;
        }
        const step = script[this.next++];
        if (!step)
            return;
        if ('command' in step) {
            this.emit('command', step.command);
        }
        else {
            this.emit('heard', step.say);
            this.keep(step.say);
        }
    }
}
