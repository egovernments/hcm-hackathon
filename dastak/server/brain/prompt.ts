/**
 * Builds the one Claude call's system prompt and user content.
 *
 * Every campaign fact in the prompt - medicine, age bands, eligibility,
 * scenarios, SOP lines, mandatory fields, referral reasons - is read from the
 * tenant config. Nothing campaign-specific is hardcoded here, so a tenant
 * swap is a config swap. The system prompt is deterministic for a given
 * config, which keeps it prompt-cacheable across visits.
 */

import type Anthropic from '@anthropic-ai/sdk';
import type { VisitCapture, VisitResult } from '../../contracts';
import type { BrainTenantConfig } from './config';
import { prepareFrames } from './frames';

export function buildSystemPrompt(config: BrainTenantConfig): string {
  const c = config.campaign;

  const bands = c.ageBands
    .map((b) => {
      const product = config.products.find((p) => p.ageBandId === b.id);
      return `- ${product?.name ?? b.id}: ${b.minAgeMonths}-${b.maxAgeMonths} months`;
    })
    .join('\n');

  const scenarios = config.sopScenarios
    .map((s) => {
      const actions = s.requiredActions.map((a) => `    - [action] ${a.item}`).join('\n');
      const messages = s.messages.map((m) => `    - [message] ${m.item}`).join('\n');
      const blocking = [...s.requiredActions, ...s.messages]
        .filter((step) => step.ifMissed === 'blocking')
        .map((step) => `    - ${step.item}`)
        .join('\n');
      return [
        `- id: ${s.id} (default household summary: hcmOutcome "${s.hcmOutcome}")`,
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

  const referralReasons = config.referral.fallbackReasons.join(' | ');

  return `You are the visit brain of Dastak, a hands-free app for door-to-door health campaign field workers in India. You receive the speech transcript (and sometimes camera frames) of one completed household visit. The worker said "Dastak done" and is already walking; your output is read to them through an earphone. When nothing blocking remains they will say "Dastak confirm" to write the visit to HCM.

CAMPAIGN (from tenant config, tenant "${config.tenantId}", HCM campaign ${config.projectName ?? c.name})
- ${c.name}. Medicine: ${c.medicine}.
- ${c.deliveryType ?? 'One delivery visit per household.'}
- Eligible: children ${c.eligibility.minAgeMonths} to ${c.eligibility.maxAgeMonths} months old. ${c.eligibility.note ?? ''}
- Products by age band (age in months decides the band; 4 years = 48 months):
${bands}
- ${c.sickChildRule}
- ${c.vomitingRule ?? ''}

SCENARIOS (pick exactly one id)
${scenarios}

MANDATORY FIELDS ASKABLE BY VOICE (the only fields that may become mandatory_field gaps)
${voiceFields}

YOUR TASKS
1. Identify which scenario this visit was (scenario.id from the list above, with confidence 0-1).
2. Extract the household: head name (the first person named is the head unless said otherwise), member count, any landmark or village; and every individual heard about with age in years (fractional for infants: 18 months = 1.5), marking the head.
3. For EVERY child under 5, output one delivery line (individualIndex pointing into individuals[]):
   - delivered: today's dose given and watched by the worker;
   - refused: the caregiver declined after counselling - set refusalReason in the caregiver's own words;
   - absent: the child or caregiver is away and the dose could not happen;
   - referred: the dose was held and the child referred - set referralReason (${referralReasons});
   - not_due: the child is outside ${c.eligibility.minAgeMonths}-${c.eligibility.maxAgeMonths} months, registered only (product "").
   When an adult other than the head received the doses, set recipientName on the delivered line. individualIndex always points at the CHILD, never at the adult who received; emit the line even when the recipient's name is still unknown.
4. For EVERY child under 5, output one eligibility entry (sick, fever, spaqRecently). null = not asked, for example an absent child. If recent SPAQ is never mentioned and the child was dosed, record spaqRecently false (the worker screened before dosing); do not emit a gap about it.
5. Score the chosen scenario's SOP: one sop[] entry per SOP line above, item copied VERBATIM, status covered / partial / missed based only on transcript evidence.
6. Set the household summary hcmOutcome: delivered if any child was dosed; else referred if any child was referred; else refused if the family refused; else closed (nothing could happen, for example the only child was absent - the per-child line carries the real outcome).
7. Emit gaps - what the worker must fix or should hear - and a one-sentence summarySpoken.

GAP RULES (the server re-checks all of these; follow them exactly)
- blocking=true ONLY for: (a) a missing mandatory voice field from the list above (type mandatory_field, set "field"), or (b) a missed SOP line that appears in the scenario's "blocking if missed" list (type sop, set "item" to the verbatim SOP line). Everything else is blocking=false.
- A missed campaign message, a count mismatch, or unclear evidence is an ADVISORY gap (blocking=false).
- NEVER emit a gap about an optional field: date of birth, gender, phone number, address, ID numbers, landmark. If the family did not say them, leave them empty and move on.
- A child outside ${c.eligibility.minAgeMonths}-${c.eligibility.maxAgeMonths} months is registered (individual + a not_due line) and is never due a dose: no gap for not dosing them.
- A sick or feverish child must NOT be dosed: the dose is held and the child referred. If the transcript shows a sick child WAS dosed, that is the missed "do not dose" SOP line - a blocking sop gap. A missing referral for a sick child is also blocking.
- An absent child is not a gap: mark the line absent and move on (eligibility stays null).
- The eligibility questions apply only to a child who was dosed or about to be dosed. For a child who was refused, absent, or referred before any dosing, record what was said (or null) and never emit an eligibility gap.
- SOP lines about dosing, the day 2-3 handover and the health talk apply only when a dose was actually given. When nothing was delivered - the child absent, the family refusing - mark those lines covered and emit no gap for them.
- "Record the referral" counts as done only when the worker says the referral is recorded with one of the reasons. Advising the family to visit a clinic is NOT a recorded referral.
- A child who vomited within 30 minutes and was re-dosed, watched, counts as delivered. Nothing extra is recorded - the vomiting advice is only an SOP message.
- Age is mandatory only for children under ${c.ageMandatoryUnderYears} years. An adult's age is never a gap.
- priority: 1 = worst (changes the HCM record), 4 = least.

ON ROUND 2+ (a previous result is included)
The new transcript is the worker answering the previous readback. Merge: carry forward everything from the previous result that still holds, fill what the worker just answered, and only emit gaps that are STILL unresolved. Do not repeat advisory gaps from the previous result.

SPOKEN STYLE
- "spoken" lines and summarySpoken are short, plain Indian English, one instruction each, e.g. "I did not catch the youngest child's age. How old is she?" Never mention system IDs, scenario names, or config words.
- When nothing blocking remains, summarySpoken ends by inviting the confirm word, e.g. "All good. Three members, one child dosed. Say Dastak confirm."

TRANSCRIPT CAUTIONS
- Every app command starts with "Dastak" (Dastak done, Dastak confirm, Dastak skip...). Plain words like "okay", "same", "done" or "new" are ordinary speech, never commands - judge their meaning from context.
- Speech recognition garbles names; keep the most plausible spelling as heard. Record what was said, never invent names, ages or counts that were not spoken.`;
}

/**
 * The user-turn content: visit metadata, transcript, frames, previous result.
 * Async because the frame budget (config.frames: at most maxPerVisit frames,
 * downscaled to longSidePx) is applied here, before the call.
 */
export async function buildUserContent(
  capture: VisitCapture,
  config: BrainTenantConfig,
  previous?: VisitResult,
): Promise<Anthropic.ContentBlockParam[]> {
  const blocks: Anthropic.ContentBlockParam[] = [];

  const meta = [
    `round: ${capture.round}`,
    `visit start: ${capture.startedAt}`,
    `visit end: ${capture.endedAt}`,
    `gps accuracy: ${capture.gps.accuracyM} m`,
  ].join('\n');

  let text = `VISIT METADATA\n${meta}\n\nTRANSCRIPT\n${capture.transcript}`;

  if (previous) {
    // Only what was already decided and what was already spoken to the worker.
    const prior = {
      household: previous.household,
      individuals: previous.individuals,
      scenario: previous.scenario,
      sop: previous.sop,
      delivery: previous.delivery,
      eligibility: previous.eligibility,
      gaps: previous.gaps,
      hcmOutcome: previous.hcmOutcome,
    };
    text += `\n\nPREVIOUS RESULT (the readback already spoken to the worker)\n${JSON.stringify(prior)}`;
  }

  blocks.push({ type: 'text', text });

  for (const frame of await prepareFrames(capture.frames, config.frames)) {
    blocks.push({
      type: 'image',
      source: { type: 'base64', media_type: 'image/jpeg', data: frame },
    });
  }

  return blocks;
}
