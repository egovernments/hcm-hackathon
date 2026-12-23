/**
 * ANTHROPIC_API_KEY is read here and nowhere else.
 *
 * Source order: process.env, then the app root's .env file. The value is
 * handed straight to the SDK client and is never logged, never included in an
 * error message, and never returned to a caller that could print it.
 */

import fs from 'node:fs';
import path from 'node:path';

import type { BrainTenantConfig, EngineConfig } from './config';

function readDotEnvKey(name: string): string | undefined {
  // __dirname is server/brain in source and dist/server/brain when compiled;
  // the .env sits at the app root either way (two or three levels up).
  const candidates = [
    path.resolve(__dirname, '..', '..', '.env'),
    path.resolve(__dirname, '..', '..', '..', '.env'),
    path.resolve(process.cwd(), '.env'),
  ];
  for (const file of candidates) {
    if (!fs.existsSync(file)) continue;
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      const m = line.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && m[1] === name) {
        return m[2]!.replace(/^["']|["']$/g, '');
      }
    }
  }
  return undefined;
}

/** The API key, or undefined when not configured. Callers must not log it. */
export function anthropicApiKey(): string | undefined {
  return process.env.ANTHROPIC_API_KEY ?? readDotEnvKey('ANTHROPIC_API_KEY');
}

/** One call's settings, with the name the timing and the eval know it by. */
export interface Engine extends EngineConfig {
  name: 'thorough' | 'fast';
}

/**
 * The engine for a role, from the tenant config (`brain.thorough`,
 * `brain.fast`). BRAIN_MODEL and BRAIN_THINKING override the thorough engine
 * only, for trying another model on the eval without editing the config.
 */
export function engineFor(name: Engine['name'], config: BrainTenantConfig): Engine {
  const engine = config.brain[name];
  if (name === 'fast') return { name, ...engine };
  const thinking = process.env.BRAIN_THINKING;
  return {
    name,
    model: process.env.BRAIN_MODEL ?? engine.model,
    thinking: thinking === 'off' || thinking === 'adaptive' ? thinking : engine.thinking,
  };
}
