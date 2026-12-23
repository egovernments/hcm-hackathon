export class VoiceEngine {
    listeners = {};
    kept = [];
    closed = false;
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
    /**
     * Call between visits. The mic and the line stay open, but nothing heard is
     * kept or reported: no transcript, partial or heard, and no command but a
     * bare "dastak". That "dastak" ends idling with an empty transcript, so words
     * after it in the same segment start the new visit and words before it are lost.
     */
    idle() {
        this.closed = true;
        this.kept = [];
    }
    /** True between idle() and the next "dastak". */
    get idling() {
        return this.closed;
    }
    keep(text) {
        if (this.closed)
            return;
        const trimmed = text.trim();
        if (!trimmed)
            return;
        this.kept.push(trimmed);
        this.emit('transcript', this.transcript);
    }
    emit(name, value) {
        if (this.closed) {
            if (name === 'transcript' || name === 'partial' || name === 'heard')
                return;
            if (name === 'command') {
                if (value !== 'dastak')
                    return;
                this.closed = false;
                this.kept = [];
            }
        }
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
