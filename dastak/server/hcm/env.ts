/**
 * Reading `.env` without a dependency.
 *
 * The sandbox injects `HCM_URL` and friends into the process environment, so
 * in deployment nothing here runs. On a laptop they live in `dastak/.env`,
 * which is gitignored and is the only place credentials ever come from.
 *
 * Deliberately a dozen lines rather than a package: this parses `KEY=value`,
 * skips blanks and `#` comments, strips one layer of surrounding quotes, and
 * stops. It is not a dotenv replacement and should not grow into one.
 *
 * **Existing environment always wins.** A value the sandbox injected must
 * never be overwritten by a stale file that happened to be copied into an
 * image.
 */

import fs from 'node:fs';
import path from 'node:path';

/** Candidate locations, in the order `config/` and `paths.ts` use. */
function envFileCandidates(): string[] {
  return [
    path.resolve(__dirname, '..', '..', '..', '.env'), // dist/server/hcm -> app root
    path.resolve(__dirname, '..', '..', '.env'), // server/hcm -> project root
    path.resolve(process.cwd(), '.env'),
  ];
}

/**
 * Load `.env` into `process.env` if one is there.
 *
 * Returns the file it used, or null — never the contents, and never a value.
 * Callers log the path, which is safe; a value would not be.
 */
export function loadDotEnv(): string | null {
  const file = envFileCandidates().find((candidate) => fs.existsSync(candidate));
  if (!file) return null;

  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;

    const key = trimmed.slice(0, eq).trim();
    if (process.env[key] !== undefined) continue;

    const raw = trimmed.slice(eq + 1).trim();
    const unquoted =
      (raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))
        ? raw.slice(1, -1)
        : raw;
    process.env[key] = unquoted;
  }

  return file;
}
