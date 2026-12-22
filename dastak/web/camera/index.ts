import { StubCamera } from './stub.js';
import type { CameraModule } from './types.js';

export { StubCamera, STUB_GPS } from './stub.js';
export { CameraErrorEvent, CameraModule, type CameraErrorCode, type Gps } from './types.js';

export function createCamera(): CameraModule {
  return new StubCamera();
}
