/**
 * The ElevenLabs realtime speech-to-text wire format.
 * https://elevenlabs.io/docs/api-reference/speech-to-text/v-1-speech-to-text-realtime
 */

import type { ScoredWord } from './trust.js';

export const SCRIBE_URL = 'wss://api.elevenlabs.io/v1/speech-to-text/realtime';
export const MODEL_ID = 'scribe_v3_live';
export const SAMPLE_RATE = 16_000;

/** How much silence ends a segment. Shorter splits "Dastak ... done" in two. */
export const VAD_SILENCE_SECS = 0.8;
export const KEEPALIVE_MS = 2000;

/** Realtime limits: 100 key terms, 1000 characters in total. */
export function limitKeyTerms(terms: readonly string[]): string[] {
  const kept: string[] = [];
  let characters = 0;
  for (const term of terms) {
    if (kept.length === 100 || characters + term.length > 1000) break;
    kept.push(term);
    characters += term.length;
  }
  return kept;
}

/** `scores`: follow each commit with its words, a confidence each. */
export function scribeUrl(token: string, keyTerms: readonly string[], scores = false): string {
  const query = new URLSearchParams({
    model_id: MODEL_ID,
    token,
    audio_format: `pcm_${SAMPLE_RATE}`,
    // There is no "en-IN" option: the codes are ISO 639.
    language_code: 'en',
    commit_strategy: 'vad',
    vad_silence_threshold_secs: String(VAD_SILENCE_SECS),
    keepalive_interval_ms: String(KEEPALIVE_MS),
  });
  if (scores) query.set('include_timestamps', 'true');
  for (const term of limitKeyTerms(keyTerms)) query.append('keyterms', term);
  return `${SCRIBE_URL}?${query}`;
}

export function audioMessage(pcm: Int16Array, commit = false): string {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return JSON.stringify({
    message_type: 'input_audio_chunk',
    audio_base_64: btoa(binary),
    commit,
    sample_rate: SAMPLE_RATE,
  });
}

export type ScribeEvent =
  | { type: 'ready' }
  | { type: 'partial'; text: string }
  | { type: 'committed'; text: string }
  | { type: 'scored'; text: string; words: ScoredWord[] }
  | { type: 'failed'; reason: string }
  | { type: 'ignore' };

/**
 * Messages that leave the session open. `commit_throttled` is not one: a live
 * test on 23 Dec 2026 showed the server closing the session right after it.
 */
const HARMLESS = new Set(['warning', 'keyterms_update_rejected']);

export function readMessage(data: string): ScribeEvent {
  let message: { message_type?: unknown; text?: unknown; error?: unknown; words?: unknown };
  try {
    message = JSON.parse(data);
  } catch {
    return { type: 'ignore' };
  }
  const kind = String(message?.message_type);
  const text = typeof message?.text === 'string' ? message.text : '';
  if (kind === 'session_started') return { type: 'ready' };
  if (kind === 'partial_transcript') return { type: 'partial', text };
  if (kind === 'committed_transcript') return { type: 'committed', text };
  if (kind === 'committed_transcript_with_timestamps') return { type: 'scored', text, words: scoredWords(message.words) };
  // Every error type carries `error`; new ones should be treated the same way.
  if (typeof message?.error === 'string' && !HARMLESS.has(kind)) return { type: 'failed', reason: kind };
  return { type: 'ignore' };
}

/** Words only, not the spaces between them. A word without a usable score keeps none. */
function scoredWords(words: unknown): ScoredWord[] {
  if (!Array.isArray(words)) return [];
  return words.flatMap((word: { type?: unknown; text?: unknown; logprob?: unknown } | null) => {
    if (word?.type !== 'word' || typeof word.text !== 'string') return [];
    const logprob = typeof word.logprob === 'number' && Number.isFinite(word.logprob) ? word.logprob : undefined;
    return [{ text: word.text, ...(logprob === undefined ? {} : { logprob }) }];
  });
}
