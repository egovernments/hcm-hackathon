// Type-check only, never compiled: importing contracts/ from the build would emit JS into it.
import type { Gps as ContractGps, VisitCapture } from '../../contracts/index.js';
import type { CameraModule, Gps } from './types.js';

type Equal<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Resolved<K extends keyof CameraModule> = CameraModule[K] extends () => Promise<infer R>
  ? NonNullable<R>
  : never;

export const gpsMatches: Equal<Gps, ContractGps> = true;
export const doorwayMatches: Equal<Resolved<'grabDoorwayFrame'>, VisitCapture['doorwayFrame']> = true;
export const framesMatch: Equal<Resolved<'stop'>, VisitCapture['frames']> = true;
