/**
 * The frame budget, applied before the Claude call.
 *
 * The camera sends up to 15 frames at 1280 px; the brain keeps at most
 * `frames.maxPerVisit` of them - evenly spaced, the first and last always
 * kept - and downscales each to `frames.longSidePx` on its long side. Both
 * numbers live in the tenant config, not here.
 *
 * Frames show people and the inside of their homes: everything stays in
 * memory, nothing is written to disk or logged. A frame sharp cannot read is
 * passed through unchanged rather than dropped - the API seeing the original
 * is the status quo, and silently losing evidence would be worse.
 */

import sharp from 'sharp';
import type { FramesConfig } from './config';

/** Evenly spaced pick of at most `max` items; the first and last always kept. */
export function sampleFrames<T>(frames: T[], max: number): T[] {
  if (max <= 0) return [];
  if (frames.length <= max) return frames;
  if (max === 1) return [frames[0]!];
  const picked: T[] = [];
  for (let i = 0; i < max; i++) {
    picked.push(frames[Math.round((i * (frames.length - 1)) / (max - 1))]!);
  }
  return picked;
}

/** Downscale a base64 JPEG to at most `longSidePx` on its long side. Never upscales. */
export async function downscaleFrame(frame: string, longSidePx: number): Promise<string> {
  try {
    const image = sharp(Buffer.from(frame, 'base64'));
    const { width = 0, height = 0 } = await image.metadata();
    if (Math.max(width, height) <= longSidePx) return frame;
    const out = await image
      .resize({ width: longSidePx, height: longSidePx, fit: 'inside', withoutEnlargement: true })
      .jpeg()
      .toBuffer();
    return out.toString('base64');
  } catch {
    return frame;
  }
}

/** Apply the whole budget: drop empties, sample, downscale (in parallel). */
export async function prepareFrames(frames: string[], config: FramesConfig): Promise<string[]> {
  const sampled = sampleFrames(frames.filter(Boolean), config.maxPerVisit);
  return Promise.all(sampled.map((f) => downscaleFrame(f, config.longSidePx)));
}
