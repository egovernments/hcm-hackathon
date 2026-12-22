import { StubCamera } from './stub.js';
export { StubCamera, STUB_GPS } from './stub.js';
export { CameraErrorEvent, CameraModule } from './types.js';
export function createCamera() {
    return new StubCamera();
}
