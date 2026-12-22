/**
 * One thing said at a time, in the order asked. `onBusy` brackets the whole
 * queue so the microphone is not unmuted between two messages.
 */
export class SpeechQueue {
    say;
    cancel;
    onBusy;
    tail = Promise.resolve();
    waiting = 0;
    generation = 0;
    constructor(say, cancel, onBusy) {
        this.say = say;
        this.cancel = cancel;
        this.onBusy = onBusy;
    }
    speak(text) {
        if (!text.trim())
            return this.tail;
        const generation = this.generation;
        if (this.waiting++ === 0)
            this.onBusy(true);
        this.tail = this.tail.then(async () => {
            try {
                if (generation === this.generation)
                    await this.say(text);
            }
            catch (error) {
                // A message that cannot be said must not block the ones behind it.
                console.error('speech failed:', error);
            }
            if (--this.waiting === 0)
                this.onBusy(false);
        });
        return this.tail;
    }
    /** Stop talking and drop what is queued. Their promises still resolve. */
    clear() {
        this.generation++;
        if (this.waiting > 0)
            this.cancel();
    }
}
