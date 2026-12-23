/**
 * One engine's Claude call for a round, with one retry on unusable output.
 *
 * Deliberately minimal: no agents, no chains, no tool loop. One request with
 * structured output (output_config.format pins the JSON schema), a hand
 * validation on top, one retry that quotes the parse error, and "not usable"
 * when even the retry fails - the caller answers with the safe fallback.
 * Which model and whether it thinks first is the engine's (env.ts).
 */

import Anthropic from '@anthropic-ai/sdk';
import type { VisitCapture, VisitResult } from '../../contracts';
import { anthropicApiKey, engineFor, type Engine } from './env';
import { loadBrainConfig, type BrainTenantConfig } from './config';
import { buildSystemPrompt, buildUserContent, cachedSystem } from './prompt';
import { buildCompactSchema, parseCompactOutput } from './compact';
import { ParseError, type RawModelResult } from './schema';
import { safeFallbackResult, toVisitResult, type BrainResult } from './rules';
import { analyseLogDetail } from './log';
import { reportTiming, type CallMeter } from './timing';

let client: Anthropic | undefined;

function getClient(): Anthropic {
  if (!client) {
    const apiKey = anthropicApiKey();
    if (!apiKey) {
      throw new Error('ANTHROPIC_API_KEY is not set (expected in the environment or dastak/.env)');
    }
    client = new Anthropic({ apiKey });
  }
  return client;
}

/** Throws when the key is missing: misconfiguration is for the operator. */
export function requireApiKey(): void {
  getClient();
}

/** Test seam: the real call is one function the tests can swap out. */
export type ModelCall = (
  system: string,
  content: Anthropic.ContentBlockParam[],
  retryNote: string | undefined,
  meter: CallMeter,
  engine: Engine,
) => Promise<string>;

/** What one engine made of a round; not usable after two failed attempts. */
export type RoundOutcome = { usable: true; result: BrainResult } | { usable: false };

export async function callClaude(
  system: string,
  content: Anthropic.ContentBlockParam[],
  retryNote: string | undefined,
  meter: CallMeter,
  engine: Engine,
): Promise<string> {
  const messages: Anthropic.MessageParam[] = [{ role: 'user', content }];
  if (retryNote) {
    messages.push({
      role: 'user',
      content: `Your previous output was rejected: ${retryNote}. Return the corrected JSON only.`,
    });
  }

  const sent = Date.now();
  // Streamed only so the first token can be timed; the reply is still read
  // whole, once, from the final message.
  const stream = getClient().messages.stream({
    model: engine.model,
    max_tokens: 4096,
    ...(engine.thinking === 'off' ? { thinking: { type: 'disabled' as const } } : {}),
    // The readback must land while the worker is still walking; low effort
    // keeps the single call inside the latency budget.
    output_config: {
      effort: 'low',
      format: { type: 'json_schema', schema: buildCompactSchema(loadBrainConfig()) },
    },
    system: cachedSystem(system),
    messages,
  });

  for await (const event of stream) {
    if (event.type === 'content_block_start') {
      meter.firstTokenMs ??= Date.now() - sent;
    } else if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
      meter.firstTextMs ??= Date.now() - sent;
    }
  }
  const response = await stream.finalMessage();
  meter.model = engine.model;
  meter.inputTokens = response.usage.input_tokens;
  meter.cacheReadTokens = response.usage.cache_read_input_tokens ?? 0;
  meter.cacheWriteTokens = response.usage.cache_creation_input_tokens ?? 0;
  meter.outputTokens = response.usage.output_tokens;

  if (response.stop_reason === 'refusal') {
    throw Object.assign(new Error('model declined the request'), { code: 'MODEL_REFUSED' });
  }
  const text = response.content.find((b) => b.type === 'text');
  if (!text || text.type !== 'text') {
    throw Object.assign(new Error('model returned no text block'), { code: 'NO_TEXT_BLOCK' });
  }
  return text.text;
}

/** Parse + sanity-check the model output; throws with a quotable reason. */
export function validateRaw(text: string, config: BrainTenantConfig): RawModelResult {
  const raw = parseCompactOutput(text, config);
  if (!config.sopScenarios.some((s) => s.id === raw.scenario.id)) {
    throw new ParseError(
      `scenario.id "${raw.scenario.id}" is not one of: ${config.sopScenarios.map((s) => s.id).join(', ')}`,
      'UNKNOWN_SCENARIO',
    );
  }
  return raw;
}

/** One round on one engine. Never throws for a model problem. */
export async function analyseRound(
  capture: VisitCapture,
  previous: VisitResult | undefined,
  call: ModelCall,
  engine: Engine,
): Promise<RoundOutcome> {
  const started = Date.now();
  const config = loadBrainConfig();
  const system = buildSystemPrompt(config);
  const prepStarted = Date.now();
  const content = await buildUserContent(capture, config, previous);
  const imagePrepMs = Date.now() - prepStarted;
  const frames = content.filter((b) => b.type === 'image').length;
  let callMs = 0;
  let rulesMs = 0;
  let attempts = 0;
  let meter: CallMeter = {};
  const report = (): void =>
    reportTiming({
      engine: engine.name,
      round: capture.round,
      frames,
      imagePrepMs,
      callMs,
      rulesMs,
      totalMs: Date.now() - started,
      attempts,
      call: meter,
    });

  let lastError = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    let text: string;
    attempts += 1;
    meter = {};
    const callStarted = Date.now();
    try {
      text = await call(system, content, attempt === 0 ? undefined : lastError, meter, engine);
      callMs += Date.now() - callStarted;
    } catch (err) {
      callMs += Date.now() - callStarted;
      // Network / API failure: a retry with the same inputs is still worth
      // one shot. The error may name the model or the endpoint but never
      // carries the key - the SDK does not echo it.
      lastError = err instanceof Error ? err.message : 'request failed';
      console.error(
        `visit ${capture.visitId} AI call failed, engine=${engine.name} attempt ${attempt + 1} of 2:`,
        analyseLogDetail(err),
      );
      continue;
    }
    const rulesStarted = Date.now();
    try {
      const raw = validateRaw(text, config);
      const result = toVisitResult(raw, capture, config, previous);
      rulesMs += Date.now() - rulesStarted;
      report();
      return { usable: true, result };
    } catch (err) {
      rulesMs += Date.now() - rulesStarted;
      lastError = err instanceof Error ? err.message : 'invalid output';
      const code = err instanceof ParseError ? err.code : 'INTERNAL';
      console.error(
        `visit ${capture.visitId} AI reply rejected: step=validate engine=${engine.name} attempt=${attempt + 1} code=${code}`,
      );
    }
  }

  report();
  return { usable: false };
}

/** One thorough round, with the safe "say Dastak done again" result as fallback. */
export async function analyseVisitWithModel(
  capture: VisitCapture,
  previous: VisitResult | undefined,
  call: ModelCall = callClaude,
): Promise<VisitResult> {
  const config = loadBrainConfig();
  if (call === callClaude) requireApiKey();
  const outcome = await analyseRound(capture, previous, call, engineFor('thorough', config));
  return outcome.usable ? outcome.result : safeFallbackResult(capture, config);
}
