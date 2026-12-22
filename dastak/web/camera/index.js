import { browserEnv } from './browser.js';
import { VisitCamera } from './camera.js';
export { VisitCamera } from './camera.js';
export { StubCamera, STUB_GPS } from './stub.js';
export { CameraErrorEvent, CameraModule } from './types.js';
export function createCamera() {
    return new VisitCamera(browserEnv());
}
