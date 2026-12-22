/**
 * One thing said at a time, in the order asked. `onBusy` brackets the whole
 * queue so the microphone is not unmuted between two messages.
 */
export class SpeechQueue {
  private tail = Promise.resolve();
  private waiting = 0;
  private generation = 0;

  constructor(
    private readonly say: (text: string) => Promise<void>,
    private readonly cancel: () => void,
    private readonly onBusy: (busy: boolean) => void,
  ) {}

  speak(text: string): Promise<void> {
    if (!text.trim()) return this.tail;
    const generation = this.generation;
    if (this.waiting++ === 0) this.onBusy(true);
    this.tail = this.tail.then(async () => {
      try {
        if (generation === this.generation) await this.say(text);
      } catch (error) {
        // A message that cannot be said must not block the ones behind it.
        console.error('speech failed:', error);
      }
      if (--this.waiting === 0) this.onBusy(false);
    });
    return this.tail;
  }

  /** Stop talking and drop what is queued. Their promises still resolve. */
  clear(): void {
    this.generation++;
    if (this.waiting > 0) this.cancel();
  }
}
