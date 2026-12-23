/**
 * Synthetic media only: macOS `say` for every spoken line, and a drawn doorway
 * with drawn medicine packs for the camera. No recording of a person is used.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

/** Who is speaking: the worker, a male or a female family member. */
export type Speaker = 'worker' | 'man' | 'woman';

export const VOICES: Record<Speaker, string> = {
  worker: 'Tara',
  man: 'Rishi',
  woman: 'Samantha',
};

const hash = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 16);

/** A 16 kHz mono WAV of `text`, cached by voice and words. */
export function speech(dir: string, speaker: Speaker, text: string): string {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${speaker}-${hash(`${VOICES[speaker]}|${text}`)}.wav`);
  if (!fs.existsSync(file)) {
    execFileSync('say', ['-v', VOICES[speaker], '-r', '170', '-o', file, '--data-format=LEI16@16000', text]);
  }
  return file;
}

/** A small seeded random generator, so a visit's doorway is the same on a re-run of that visit only. */
export function seeded(seed: string): () => number {
  let state = parseInt(hash(seed).slice(0, 8), 16) || 1;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return ((state >>> 0) % 10_000) / 10_000;
  };
}

const escapeXml = (s: string) => s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** SVG of a doorway (colours and shapes from the seed) with the given packs held up in front. */
export function doorwaySvg(seed: string, packs: string[]): string {
  const rnd = seeded(seed);
  const hue = Math.floor(rnd() * 360);
  const blocks = Array.from({ length: 14 }, () => {
    const x = Math.floor(rnd() * 600);
    const y = Math.floor(rnd() * 420);
    const w = 30 + Math.floor(rnd() * 160);
    const h = 30 + Math.floor(rnd() * 160);
    const l = 20 + Math.floor(rnd() * 60);
    return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="hsl(${(hue + rnd() * 90) % 360},45%,${l}%)"/>`;
  }).join('');
  const door = `<rect x="230" y="60" width="180" height="360" fill="hsl(${(hue + 180) % 360},50%,30%)" stroke="#222" stroke-width="6"/>`;
  const packBoxes = packs
    .map((pack, i) => {
      const x = 40 + i * 200;
      const tablets = Array.from(
        { length: 4 },
        (_, t) => `<circle cx="${x + 30 + t * 40}" cy="350" r="12" fill="#f5f5f5" stroke="#999"/>`,
      ).join('');
      return (
        `<rect x="${x}" y="260" width="180" height="120" rx="8" fill="#ffffff" stroke="#1d4ed8" stroke-width="5"/>` +
        `<text x="${x + 90}" y="300" font-family="Helvetica, Arial, sans-serif" font-size="30" font-weight="700" text-anchor="middle" fill="#1d4ed8">${escapeXml(pack)}</text>` +
        `<text x="${x + 90}" y="325" font-family="Helvetica, Arial, sans-serif" font-size="14" text-anchor="middle" fill="#333">SP + AQ blister</text>` +
        tablets
      );
    })
    .join('');
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480">` +
    `<rect width="640" height="480" fill="hsl(${hue},30%,70%)"/>${blocks}${door}${packBoxes}</svg>`
  );
}

/**
 * A Motion-JPEG file for Chrome's fake camera: the doorway alone for a few
 * seconds, then the doorway with the packs held up. Chrome loops it.
 */
export async function cameraClip(dir: string, seed: string, packs: string[]): Promise<string> {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `camera-${hash(`${seed}|${packs.join(',')}`)}.mjpeg`);
  if (fs.existsSync(file)) return file;
  // sharp is a dependency of the app, one folder up; the harness borrows it.
  const require = createRequire(import.meta.url);
  const sharp = require('sharp') as (input: Buffer) => { jpeg: (o: object) => { toBuffer: () => Promise<Buffer> } };
  const plain = await sharp(Buffer.from(doorwaySvg(seed, []))).jpeg({ quality: 80 }).toBuffer();
  const held = await sharp(Buffer.from(doorwaySvg(seed, packs))).jpeg({ quality: 80 }).toBuffer();
  // 10 fps: 3 s of doorway, then 27 s with the packs.
  const frames = [...Array<Buffer>(30).fill(plain), ...Array<Buffer>(270).fill(held)];
  fs.writeFileSync(file, Buffer.concat(frames));
  return file;
}
