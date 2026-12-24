/**
 * `GET /api/voice/token`: a single-use ElevenLabs token for the phone.
 * `GET /api/voice/config`: the tenant's speech language and earphone sounds.
 *
 * ELEVENLABS_API_KEY is read here and only sent to ElevenLabs. It is never
 * returned, logged or put in an error message.
 */

import fs from 'node:fs';
import path from 'node:path';

import type { Request, Response } from 'express';

import { loadTenantConfig, type TenantConfig } from '../../config';
import { CONFIG_ROOT } from '../paths';

export const TOKEN_URL = 'https://api.elevenlabs.io/v1/single-use-token/realtime_scribe';
const UPSTREAM_TIMEOUT_MS = 6000;

export interface VoiceTokenDeps {
  apiKey: () => string | undefined;
  fetch: typeof fetch;
  glossaryPath: string;
}

/** Key terms bias recognition; without them voice still works, so this never throws. */
export function loadKeyTerms(glossaryPath: string): string[] {
  try {
    const { keyTerms } = JSON.parse(fs.readFileSync(glossaryPath, 'utf8')) as { keyTerms?: unknown };
    if (!Array.isArray(keyTerms)) throw new Error('"keyTerms" is not a list');
    return keyTerms.filter((term): term is string => typeof term === 'string' && term.trim() !== '');
  } catch (err) {
    console.error('speech glossary not loaded:', err instanceof Error ? err.message : err);
    return [];
  }
}

export function createVoiceTokenHandler(deps: VoiceTokenDeps) {
  return async function (_req: Request, res: Response): Promise<void> {
    // A token works once; a cached one would fail on the next reconnect.
    res.set('Cache-Control', 'no-store');

    const fail = (status: number, error: string) => {
      console.error(`voice token: ${error}`);
      res.status(status).json({ error });
    };

    const key = deps.apiKey();
    if (!key) {
      fail(503, 'ELEVENLABS_API_KEY is not set on the server. Add it to dastak/.env.');
      return;
    }

    try {
      const upstream = await deps.fetch(TOKEN_URL, {
        method: 'POST',
        headers: { 'xi-api-key': key },
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
      if (!upstream.ok) {
        // Status only: the upstream body is not ours to repeat.
        fail(
          502,
          `ElevenLabs refused the token request (HTTP ${upstream.status}). ` +
            'Check ELEVENLABS_API_KEY in dastak/.env; if it appears twice, the first line wins.',
        );
        return;
      }
      const body = (await upstream.json()) as { token?: unknown };
      if (typeof body.token !== 'string' || !body.token) {
        fail(502, 'ElevenLabs answered without a token.');
        return;
      }
      res.status(200).json({ token: body.token, keyTerms: loadKeyTerms(deps.glossaryPath) });
    } catch (err) {
      // The error name only: a fetch error message could quote the request.
      fail(502, `Could not reach ElevenLabs (${err instanceof Error ? err.name : 'error'}).`);
    }
  };
}

export const voiceTokenHandler = createVoiceTokenHandler({
  apiKey: () => process.env.ELEVENLABS_API_KEY,
  fetch: (...args) => fetch(...args),
  glossaryPath: path.join(CONFIG_ROOT, 'speech-glossary.json'),
});

/** The sounds the phone may play, every one off unless the tenant turns them on. */
export interface Sounds {
  enabled: boolean;
  processing: boolean;
  saved: boolean;
  failed: boolean;
}

export const NO_SOUNDS: Readonly<Sounds> = { enabled: false, processing: false, saved: false, failed: false };

/** `enabled` must be true; then each sound is on unless set to false. */
export function soundsFrom(config: unknown): Sounds {
  const given = (config ?? {}) as Partial<Record<keyof Sounds, unknown>>;
  if (given.enabled !== true) return { ...NO_SOUNDS };
  return {
    enabled: true,
    processing: given.processing !== false,
    saved: given.saved !== false,
    failed: given.failed !== false,
  };
}

/**
 * `{ lang, sounds }`. `lang` is null when the tenant sets none; with no
 * readable config, `lang` is null and every sound is off.
 */
export function createVoiceConfigHandler(load: () => Pick<TenantConfig, 'speechVoice' | 'sounds'>) {
  return function (_req: Request, res: Response): void {
    let lang: unknown;
    let sounds: Sounds = { ...NO_SOUNDS };
    try {
      const config = load();
      lang = config.speechVoice?.lang;
      sounds = soundsFrom(config.sounds);
    } catch {
      console.error('voice config: status=200 code=NO_TENANT_CONFIG');
    }
    res.json({ lang: typeof lang === 'string' && lang.trim() ? lang.trim() : null, sounds });
  };
}

export const voiceConfigHandler = createVoiceConfigHandler(() => loadTenantConfig());
