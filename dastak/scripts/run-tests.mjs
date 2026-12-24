// Runs every module's tests offline: `node scripts/run-tests.mjs [module ...]`.
//
// With no arguments it runs all of them. It rebuilds from a clean dist/ so a
// deleted test cannot linger as stale JavaScript, and it fails when a module
// matches no test file: `node --test` with an empty glob passes silently.
import { spawnSync } from 'node:child_process';
import { globSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const WEB = ['camera', 'evidence', 'visit', 'voice', 'supervisor'];

/** Each module and the files that hold its tests, relative to dastak/. */
const SUITES = {
  brain: ['dist/server/brain/**/*.test.js'],
  server: ['dist/server/**/*.test.js'],
  voice: ['web/voice/tests/*.test.js'],
  camera: ['web/camera/tests/*.test.js'],
  visit: ['web/visit/*.test.js'],
  evidence: ['web/evidence/tests/*.test.js'],
  supervisor: ['web/supervisor/*.test.js'],
};

/**
 * Set to empty, these keep every test offline. `loadDotEnv` never overrides a
 * variable that is already set, so a laptop's .env cannot switch a live test on.
 */
const OFFLINE = [
  'ANTHROPIC_API_KEY',
  'ELEVENLABS_API_KEY',
  'EVIDENCE_URL',
  'HCM_URL',
  'HCM_USERNAME',
  'HCM_PASSWORD',
  'DATABASE_URL',
  'TEAMDB_URL',
];

function run(command, args, env = process.env) {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit', env });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const asked = process.argv.slice(2);
for (const name of asked) {
  if (!(name in SUITES)) {
    console.error(`Unknown module "${name}". Known: ${Object.keys(SUITES).join(', ')}`);
    process.exit(2);
  }
}
const modules = asked.length > 0 ? asked : Object.keys(SUITES);

const tsc = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc');
rmSync(path.join(root, 'dist'), { recursive: true, force: true });
run(process.execPath, [tsc, '-p', 'tsconfig.json']);
for (const web of WEB.filter((m) => modules.includes(m))) {
  run(process.execPath, [tsc, '-p', `web/${web}/tsconfig.json`]);
}

const files = new Set();
for (const name of modules) {
  const found = SUITES[name].flatMap((pattern) => globSync(pattern, { cwd: root }));
  if (found.length === 0) {
    console.error(`No test files found for "${name}" (${SUITES[name].join(', ')}).`);
    process.exit(1);
  }
  for (const file of found) files.add(file);
}

const env = { ...process.env };
for (const key of OFFLINE) env[key] = '';
run(process.execPath, ['--test', ...[...files].sort()], env);
