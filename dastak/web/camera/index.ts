import { browserEnv } from './browser.js';
import { VisitCamera } from './camera.js';

export { VisitCamera, type CameraEnv, type VideoFeed } from './camera.js';
export { StubCamera, STUB_GPS } from './stub.js';
export { CameraErrorEvent, CameraModule, type CameraErrorCode, type Gps } from './types.js';

export function createCamera(): VisitCamera {
  return new VisitCamera(browserEnv());
}
