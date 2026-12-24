/** Same shape as `Gps` in contracts/index.ts; contract-check.ts keeps them equal. */
export interface Gps {
  lat: number;
  lng: number;
  accuracyM: number;
}

export type CameraErrorCode =
  | 'camera_blocked'
  | 'camera_failed'
  | 'location_blocked'
  | 'location_unavailable'
  | 'screen_lock'
  | 'not_started';

/** Dispatched as `error`. `spoken` is for the earphone; this module never speaks. */
export class CameraErrorEvent extends Event {
  constructor(
    readonly code: CameraErrorCode,
    readonly spoken: string,
  ) {
    super('error');
  }
}

export abstract class CameraModule extends EventTarget {
  /** Start a visit. False when there is no camera; an `error` event says why. */
  abstract start(): Promise<boolean>;
  /** Base64 JPEG without a data: prefix, or null with an `error` event. */
  abstract grabDoorwayFrame(): Promise<string | null>;
  /** This visit's best fix (still available after stop), or null with an `error` event. */
  abstract getGps(): Promise<Gps | null>;
  /**
   * The latest position from the shift's location watch, if it is younger than
   * `maxAgeMs` and within `maxAccuracyM`; else null. Only while a visit is
   * open: between doors no position leaves the module (#461).
   */
  heldGps(_maxAgeMs: number, _maxAccuracyM: number): Gps | null {
    return null;
  }
  /** End the visit and return the sampled frames, oldest first. */
  abstract stop(): Promise<string[]>;

  /** Returns a function that removes the listener. */
  onError(listener: (error: CameraErrorEvent) => void): () => void {
    const handler = (event: Event) => listener(event as CameraErrorEvent);
    this.addEventListener('error', handler);
    return () => this.removeEventListener('error', handler);
  }

  protected emit(code: CameraErrorCode, spoken: string): void {
    this.dispatchEvent(new CameraErrorEvent(code, spoken));
  }
}
