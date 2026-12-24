import fs from 'node:fs';
import path from 'node:path';

/**
 * Resolve a directory that ships alongside the code but not inside `dist`.
 *
 * Compiled, this file lives at `dist/server/`; run straight from source it
 * lives at `server/`. The container copies `web/` and `config/` to the app
 * root either way, so try each plausible root and take the first that exists.
 */
function resolveSibling(name: string): string {
  const candidates = [
    path.resolve(__dirname, '..', '..', name), // dist/server -> app root
    path.resolve(__dirname, '..', name), // server -> project root
    path.resolve(process.cwd(), name),
  ];
  return candidates.find((c) => fs.existsSync(c)) ?? candidates[0]!;
}

export const WEB_ROOT = resolveSibling('web');
export const CONFIG_ROOT = resolveSibling('config');
