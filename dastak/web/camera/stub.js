import { TEST_IMAGE } from './test-image.js';
import { CameraModule } from './types.js';
export const STUB_GPS = { lat: 12.9716, lng: 77.5946, accuracyM: 8 };
/** No camera, no GPS, no permissions: for building M6 on a desk. */
export class StubCamera extends CameraModule {
    running = false;
    async start() {
        this.running = true;
        return true;
    }
    async grabDoorwayFrame() {
        if (this.running)
            return TEST_IMAGE;
        this.emit('not_started', 'Camera not started. Carry on without photos.');
        return null;
    }
    async getGps() {
        return { ...STUB_GPS };
    }
    async stop() {
        if (!this.running)
            return [];
        this.running = false;
        return Array(10).fill(TEST_IMAGE);
    }
}
