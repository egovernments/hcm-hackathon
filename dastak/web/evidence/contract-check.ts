// Type-check only, never compiled: importing contracts/ from the build would emit JS into it.
import type { SkipRecord, VisitCapture } from '../../contracts/index.js';
import type { sampleCapture, sampleSkip } from './sample-visit.js';

type Fits<A, B> = [A] extends [B] ? true : false;

export const captureFits: Fits<ReturnType<typeof sampleCapture>, VisitCapture> = true;
export const skipFits: Fits<ReturnType<typeof sampleSkip>, SkipRecord> = true;
