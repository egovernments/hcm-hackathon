/** `max` evenly spaced items, first and last included; everything when there are fewer. */
export function pickEvenly<T>(items: readonly T[], max: number): T[] {
  if (items.length <= max) return [...items];
  const step = (items.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => items[Math.round(i * step)]!);
}

/**
 * Holds a visit of any length in bounded memory: when full it drops every other
 * frame and keeps half as often from then on, so what is left stays evenly spaced.
 */
export class FrameBuffer<T> {
  private kept: T[] = [];
  private stride = 1;
  private count = 0;
  private latest: T | undefined;

  constructor(private readonly capacity = 60) {}

  add(item: T): void {
    this.latest = item;
    if (this.count++ % this.stride !== 0) return;
    this.kept.push(item);
    if (this.kept.length > this.capacity) {
      this.kept = this.kept.filter((_, i) => i % 2 === 0);
      this.stride *= 2;
    }
  }

  /** Oldest first, always ending with the most recent item added. */
  all(): T[] {
    const lastWasKept = this.count === 0 || (this.count - 1) % this.stride === 0;
    return lastWasKept ? [...this.kept] : [...this.kept, this.latest!];
  }

  get size(): number {
    return this.count;
  }
}
