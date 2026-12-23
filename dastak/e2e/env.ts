/**
 * The two passwords the checks need, read from a .env file at run time.
 *
 * Values never leave this module except to the request that needs them: no
 * logging, no file, no error message carries one.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface Secrets {
  checkPassword: string;
  supervisorPasscode: string;
}

const here = path.dirname(fileURLToPath(import.meta.url));

/** The sandbox session's .env, beside this worktree; E2E_ENV_FILE overrides it. */
export const DEFAULT_ENV_FILE = path.resolve(here, '../../../dastak-s1/dastak/.env');

/**
 * KEY=value lines. The first of a repeated key wins, as in the app's own
 * loader, which never overrides a value it already has. Quotes are stripped.
 */
export function parseEnv(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 1) continue;
    const key = line.slice(0, eq).replace(/^export\s+/, '').trim();
    const value = line.slice(eq + 1).trim().replace(/^(['"])(.*)\1$/, '$2');
    if (!out.has(key)) out.set(key, value);
  }
  return out;
}

export function loadSecrets(file = process.env.E2E_ENV_FILE || DEFAULT_ENV_FILE): Secrets {
  if (!fs.existsSync(file)) throw new Error(`env file not found: ${file}`);
  const env = parseEnv(fs.readFileSync(file, 'utf8'));
  const checkPassword = env.get('CHECK_PASSWORD') ?? '';
  const supervisorPasscode = env.get('SUPERVISOR_PASSCODE') ?? '';
  const missing = [!checkPassword && 'CHECK_PASSWORD', !supervisorPasscode && 'SUPERVISOR_PASSCODE'].filter(Boolean);
  if (missing.length) throw new Error(`missing in env file: ${missing.join(', ')}`);
  return { checkPassword, supervisorPasscode };
}
