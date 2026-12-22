/**
 * Builds the one Claude call's system prompt and user content.
 *
 * Every campaign fact in the prompt - medicine, age bands, eligibility,
 * scenarios, SOP lines, mandatory fields - is read from the tenant config.
 * Nothing campaign-specific is hardcoded here, so a tenant swap is a config
 * swap. The system prompt is deterministic for a given config, which keeps it
 * prompt-cacheable across visits.
 */

import type Anthropic from '@anthropic-ai/sdk';
import type { VisitCapture, VisitResult } from '../../contracts';
import type { BrainTenantConfig } from './config';

export function buildSystemPrompt(config: BrainTenantConfig): string {
  const c = config.campaign;

  const bands = c.ageBands
    .map((b) => `- ${b.id}: ${b.label} (${b.minAgeMonths}-${b.maxAgeMonths} months)`)
    .join('\n');

  const scenarios = config.sopScenarios
    .map((s) => {
      const actions = s.requiredActions.map((a) => `    - [action] ${a}`).join('\n');
      const messages = s.messages.map((m) => `    - [message] ${m}`).join('\n');
      const blocking = s.blockingIfMissed.map((b) => `    - ${b}`).join('\n');
      return [
        `- id: ${s.id} (files as hcmOutcome "${s.hcmOutcome}")`,
        `  cues: ${s.cues.join('; ')}`,
        `  SOP lines (copy these VERBATIM into sop[].item):`,
        actions,
        messages,
        `  blocking if missed (the only sop gaps allowed to block):`,
        blocking || '    - (none)',
      ].join('\n');
    })
    .join('\n');

  const voiceFields = config.mandatoryFields
    .filter((f) => f.askByVoice)
    .map((f) => {
      const scope = f.appliesToChildrenUnderYears
        ? ` (only for children under ${f.appliesToChildrenUnderYears} years)`
        : '';
      return `- ${f.entity}.${f.field}${scope} - if missing, gap field="${f.field}", ask: "${f.prompt}"`;
    })
    .join('\n');

  return `You are the visit brain of Dastak, a hands-free app for door-to-door health campaign field workers in India. You receive the speech transcript (and sometimes camera frames) of one completed household visit. The worker is already walking to the next door; your output is read to them through an earphone.

CAMPAIGN (from tenant config, tenant "${config.tenantId}")
- ${c.name}. Medicine: ${c.medicine}.
- Eligible: children ${c.eligibility.minAgeMonths} to ${c.eligibility.maxAgeMonths} months old. ${c.eligibility.note ?? ''}
- Doses: ${c.dosesPerEligibleChild} per eligible child per round, by age band:
${bands}
- ${c.sickChildRule}

SCENARIOS (pick exactly one id)
${scenarios}

MANDATORY FIELDS ASKABLE BY VOICE (the only fields that may become mandatory_field gaps)
${voiceFields}

YOUR TASKS
1. Identify which scenario this visit was (scenario.id from the list above, with confidence 0-1).
2. Extract the household: head name, member count, any landmark; and every individual heard about, with age in years (fractional for infants: 7 months = 0.58), marking the head.
3. Score the chosen scenario's SOP: one sop[] entry per SOP line above, item copied VERBATIM, status covered / partial / missed based only on transcript evidence.
4. Reconstruct the delivery: one delivery[] line per age band involved, due = number of eligible children in that band, counted = doses actually handed over per the transcript. When someone other than the head received the medicine, set recipientName.
5. Emit gaps - what the worker must fix or should hear - and a one-sentence summarySpoken.

GAP RULES (the server re-checks all of these; follow them exactly)
- blocking=true ONLY for: (a) a missing mandatory voice field from the list above (type mandatory_field, set "field"), or (b) a missed SOP line that appears in the scenario's "blocking if missed" list (type sop, set "item" to the verbatim SOP line). Everything else is blocking=false.
- A missed campaign message, a count mismatch, or unclear evidence is an ADVISORY gap (blocking=false).
- NEVER emit a gap about an optional field: date of birth, gender, phone number, address lines, landmark. If the worker did not say them, leave them empty and move on.
- A child outside ${c.eligibility.minAgeMonths}-${c.eligibility.maxAgeMonths} months is recorded as an individual but is NOT due any dose. Not dosing them is correct: no gap, and they do not count in any delivery line's "due".
- A child reported sick (fever, illness) must NOT be dosed and must be referred. If the transcript shows a sick child WAS dosed, that is a missed "Do not give SPAQ to the sick child" SOP line - a blocking sop gap.
- Age is mandatory only for children under ${c.ageMandatoryUnderYears} years. An adult's age is never a gap.
- priority: 1 = worst (changes the HCM record), 4 = least.

ON ROUND 2+ (a previous result is included)
The new transcript is the worker answering the previous readback. Merge: carry forward everything from the previous result that still holds, fill what the worker just answered, and only emit gaps that are STILL unresolved. Do not repeat advisory gaps from the previous result.

SPOKEN STYLE
- "spoken" lines and summarySpoken are short, plain Indian English, one instruction each, e.g. "I did not catch the youngest child's age. How old is she?" Never mention system IDs, scenario names, or config words.

TRANSCRIPT CAUTIONS
- The transcript is ordinary conversation. Words like "okay", "same", "new", "done" are usually just people talking, not app commands. Judge meaning from context.
- Speech recognition garbles names; keep the most plausible spelling as heard. Record what was said, never invent names, ages or counts that were not spoken.`;
}

/** The user-turn content: visit metadata, transcript, frames, previous result. */
export function buildUserContent(
  capture: VisitCapture,
  previous?: VisitResult,
): Anthropic.ContentBlockParam[] {
  const blocks: Anthropic.ContentBlockParam[] = [];

  const meta = [
    `round: ${capture.round}`,
    `visit start: ${capture.startedAt}`,
    `visit end: ${capture.endedAt}`,
    `gps accuracy: ${capture.gps.accuracyM} m`,
  ].join('\n');

  let text = `VISIT METADATA\n${meta}\n\nTRANSCRIPT\n${capture.transcript}`;

  if (previous) {
    // Strip frames-free, speech-free noise: the model only needs what was
    // already decided and what was already spoken to the worker.
    const prior = {
      household: previous.household,
      individuals: previous.individuals,
      scenario: previous.scenario,
      sop: previous.sop,
      delivery: previous.delivery,
      gaps: previous.gaps,
      hcmOutcome: previous.hcmOutcome,
    };
    text += `\n\nPREVIOUS RESULT (round ${capture.round > 1 ? capture.round - 1 : 1} readback already spoken to the worker)\n${JSON.stringify(prior)}`;
  }

  blocks.push({ type: 'text', text });

  for (const frame of capture.frames.slice(0, 8)) {
    if (!frame) continue;
    blocks.push({
      type: 'image',
      source: { type: 'base64', media_type: 'image/jpeg', data: frame },
    });
  }

  return blocks;
}
