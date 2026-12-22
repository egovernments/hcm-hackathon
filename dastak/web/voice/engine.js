export class VoiceEngine {
    listeners = {};
    kept = [];
    /** Returns a function that removes the listener. */
    on(name, listener) {
        const set = (this.listeners[name] ??= new Set());
        set.add(listener);
        return () => void set.delete(listener);
    }
    get transcript() {
        return this.kept.join(' ');
    }
    /** Call at the start of a visit. */
    clearTranscript() {
        this.kept = [];
    }
    keep(text) {
        const trimmed = text.trim();
        if (!trimmed)
            return;
        this.kept.push(trimmed);
        this.emit('transcript', this.transcript);
    }
    emit(name, value) {
        for (const listener of this.listeners[name] ?? []) {
            // One broken listener must not stop the ears.
            try {
                listener(value);
            }
            catch (error) {
                console.error(`voice "${name}" listener failed:`, error);
            }
        }
    }
}
