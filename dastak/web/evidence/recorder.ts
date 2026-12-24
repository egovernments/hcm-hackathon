/**
 * A compressed copy of the microphone for the test log. It opens its own stream
 * and never touches the voice engine's, and no failure here stops a test.
 */

import type { Audio } from './payload.js';

export const BITS_PER_SECOND = 16_000;
/** Under 10 MB once base64: nearly an hour at this bitrate. */
export const MAX_BYTES = 7_000_000;
const PREFERRED = 'audio/webm;codecs=opus';
const STOP_TIMEOUT_MS = 2000;

export interface RecorderEnv {
  getUserMedia(constraints: MediaStreamConstraints): Promise<MediaStream>;
  MediaRecorder: typeof MediaRecorder;
}

export interface Recording {
  audio: Audio | null;
  bytes: number;
  /** Why there is no audio, or why it is short. */
  problem?: string;
}

interface Run {
  chunks: Blob[];
  stream?: MediaStream;
  recorder?: MediaRecorder;
  stopped?: Promise<void>;
  problem?: string;
  cancelled: boolean;
  opened: Promise<void>;
}

export class MicRecorder {
  private run: Run | null = null;

  constructor(private readonly env?: RecorderEnv) {}

  /** Does nothing if already recording. */
  start(constraints: () => Promise<MediaStreamConstraints>): Promise<void> {
    if (this.run) return this.run.opened;
    const run: Run = { chunks: [], cancelled: false, opened: Promise.resolve() };
    this.run = run;
    run.opened = this.open(run, constraints);
    return run.opened;
  }

  async stop(): Promise<Recording> {
    const run = this.run;
    if (!run) return { audio: null, bytes: 0, problem: 'recording never started' };
    this.run = null;
    run.cancelled = true;
    const { recorder } = run;
    if (recorder) {
      // Already inactive means the microphone went away mid-run.
      if (recorder.state === 'inactive') run.problem ??= 'recording ended early';
      else recorder.stop();
      await Promise.race([
        run.stopped,
        new Promise((resolve) => setTimeout(resolve, STOP_TIMEOUT_MS)),
      ]);
    }
    release(run);
    if (!run.chunks.length) {
      return { audio: null, bytes: 0, problem: run.problem ?? 'nothing was recorded' };
    }
    const blob = new Blob(run.chunks);
    // The logger picks the file extension from the type; codec parameters only confuse Drive.
    const mimeType = (recorder?.mimeType || PREFERRED).split(';')[0]!;
    return {
      audio: { mimeType, base64: await toBase64(blob) },
      bytes: blob.size,
      ...(run.problem ? { problem: run.problem } : {}),
    };
  }

  private async open(run: Run, constraints: () => Promise<MediaStreamConstraints>): Promise<void> {
    try {
      const env = this.env ?? {
        getUserMedia: (c: MediaStreamConstraints) => navigator.mediaDevices.getUserMedia(c),
        MediaRecorder,
      };
      const stream = await env.getUserMedia(await constraints());
      run.stream = stream;
      if (run.cancelled) return release(run);
      const recorder = new env.MediaRecorder(stream, {
        audioBitsPerSecond: BITS_PER_SECOND,
        ...(env.MediaRecorder.isTypeSupported(PREFERRED) ? { mimeType: PREFERRED } : {}),
      });
      let bytes = 0;
      recorder.ondataavailable = (event) => {
        if (!event.data.size || bytes > MAX_BYTES) return;
        bytes += event.data.size;
        if (bytes <= MAX_BYTES) return void run.chunks.push(event.data);
        run.problem = 'recording stopped at the size limit';
        recorder.stop();
        release(run);
      };
      run.stopped = new Promise((resolve) => (recorder.onstop = () => resolve()));
      recorder.onerror = () => (run.problem = 'the recorder reported an error');
      // In slices, so a run cut short still has audio.
      recorder.start(1000);
      run.recorder = recorder;
    } catch (error) {
      run.problem = `could not record (${(error as Error | null)?.name ?? 'error'})`;
      release(run);
    }
  }
}

function release(run: Run): void {
  run.stream?.getTracks().forEach((track) => track.stop());
}

export async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let at = 0; at < bytes.length; at += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  }
  return btoa(binary);
}
