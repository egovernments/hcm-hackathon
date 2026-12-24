import { TEST_IMAGE } from './test-image.js';
import { CameraModule, type Gps } from './types.js';

export const STUB_GPS: Readonly<Gps> = { lat: 12.9716, lng: 77.5946, accuracyM: 8 };

/** No camera, no GPS, no permissions: for building M6 on a desk. */
export class StubCamera extends CameraModule {
  private running = false;

  async start(): Promise<boolean> {
    this.running = true;
    return true;
  }

  async grabDoorwayFrame(): Promise<string | null> {
    if (this.running) return TEST_IMAGE;
    this.emit('not_started', 'Camera not started. Carry on without photos.');
    return null;
  }

  async getGps(): Promise<Gps | null> {
    return { ...STUB_GPS };
  }

  async stop(): Promise<string[]> {
    if (!this.running) return [];
    this.running = false;
    return Array<string>(10).fill(TEST_IMAGE);
  }
}
