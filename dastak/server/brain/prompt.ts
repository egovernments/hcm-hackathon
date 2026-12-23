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
import { openSteps } from './merge';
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
      const steps = [...s.requiredActions, ...s.messages]
        .map((step) => `    - ${step.id}: ${step.item}`)
        .join('\n');
      return [
        `- id: ${s.id} (default household summary: hcmOutcome "${s.hcmOutcome}")`,
        `  cues: ${s.cues.join('; ')}`,
        `  SOP steps (report each by its id in sop[]):`,
        steps,
      ].join('\n');
    })
    .join('\n');

  const voiceFields = config.mandatoryFields
    .filter((f) => f.askByVoice)
    .map((f) => {
      const scope = f.appliesToChildrenUnderYears
        ? ` (only for children under ${f.appliesToChildrenUnderYears} years)`
        : '';
      return `- ${f.entity}.${f.field}${scope}`;
    })
    .join('\n');

  const mishearings = Object.entries(config.mishearings)
    .map(([heard, meant]) => `- "${heard}" may mean "${meant}"`)
    .join('\n');

  const referralReasons = config.referral.fallbackReasons.join(' | ');

  return `You are the visit brain of Dastak, a hands-free app for door-to-door health campaign field workers in India. You receive the speech transcript (and sometimes camera frames) of one household visit. The worker said "Dastak done". You report facts only: who lives there, what happened to each child, and which SOP steps were covered or missed. You never write anything the worker hears and you never give advice; the app builds every spoken line from approved wording.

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

FIELDS THE APP NEEDS FROM SPEECH (leave empty or null when not said)
${voiceFields}

YOUR TASKS
1. Identify which scenario this visit was (scenario.id from the list above, with confidence 0-1).
2. Extract the household: head name (the first person named is the head unless said otherwise), member count, any landmark or village; and every individual heard about with age in years (fractional for infants: 18 months = 1.5), marking the head. memberCount is the number of people the family states; only if no number is stated, count the people described. Never lower memberCount to match the names given. memberCountCorrection is null unless someone explicitly corrects the number of people (for example "only three people live here"): then give the corrected count and the exact transcript words. List a person who is described but never named with name "". ageYears is null when the age was not said.
3. For EVERY child under 5 (or who may be under 5, when the age was not said), output one delivery line (individualIndex pointing into individuals[]):
   - delivered: today's dose was given, even if the child is sick and even if a referral was recorded afterwards;
   - refused: the caregiver declined - set refusalReason in the caregiver's own words, null if no reason was said;
   - absent: the child or caregiver is away and the dose could not happen;
   - referred: the dose was held because the child is sick - set referralReason (${referralReasons});
   - not_due: the child is outside ${c.eligibility.minAgeMonths}-${c.eligibility.maxAgeMonths} months, registered only (product "").
   Also set referralReason on a delivered line when the worker records a referral for that sick child. Whenever referralReason is set, referralQuote is the exact transcript words that record the referral; advice to visit a clinic is not a record. packGiven is the product name actually handed over to this child, only if said or clearly visible in a photo, else null; never work it out from the age.
   When an adult other than the head received the doses, set recipientName on the delivered line, null if that adult was never named. individualIndex always points at the CHILD.
4. For EVERY such child, output one eligibility entry (sick, fever, spaqRecently). null = not asked. If recent SPAQ is never mentioned and the child was dosed, record spaqRecently false. Record sick and fever true whenever the family reports it, even if the child was dosed anyway. Vomiting a dose within 30 minutes is not "sick".
5. Report the chosen scenario's SOP: one sop[] entry per step id above, status covered / partial / missed based only on transcript evidence, and quote = the exact transcript words that show it was done ("" if it was not).
6. Set the household summary hcmOutcome: delivered if any child was dosed; else referred if any child was referred; else refused if the family refused; else closed.
7. photos: dosesSeen is the number of children the photos or transcript show being given today's dose, null if it cannot be told. unclear is true only when photos were sent and none shows the medicine packs clearly; false when there are no photos.

HOW TO JUDGE STEPS
- A step that does not apply is covered: dosing, day 2-3 handover and health talk steps when nothing was delivered; eligibility questions for a child who was refused, absent, or held before any dosing.
- "Do not dose the sick child" is missed only if the transcript shows a sick or feverish child WAS dosed.
- "Record the referral" is covered only when the worker says the referral is recorded with one of the reasons. Advising the family to visit a clinic is NOT a recorded referral.
- A child who vomited within 30 minutes and was re-dosed, watched, counts as delivered.

TRANSCRIPT CAUTIONS
- Known speech recognition errors, to be read by context (quotes still copy the transcript as written):
${mishearings}
- Every app command starts with "Dastak". Plain words like "okay", "same", "done" or "new" are ordinary speech, never commands.
- Speech recognition garbles names; keep the spelling as it appears in the transcript. Record what was said, never invent names, ages or counts that were not spoken.

ON ROUND 2+ (a previous result is included)
The transcript holds the whole visit so far. Keep the previous individuals in the same order with the same spellings and add new people after them. Carry forward everything that still holds and fill only what was actually said since. Never drop a person or change an earlier answer to make a problem go away. For each step listed as still open, add a sop[] entry even if it belongs to another scenario; mark it covered only with the words that did it.`;
}

/**
 * The system prompt as the one cached block of the request. It holds
 * everything that is the same for every visit of a tenant (campaign, SOP
 * steps, mandatory fields, tasks), so the marker sits at its end; the visit's
 * own transcript and frames come after it and are never cached.
 */
export function cachedSystem(system: string): Anthropic.TextBlockParam[] {
  return [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }];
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
      hcmOutcome: previous.hcmOutcome,
    };
    text += `\n\nPREVIOUS RESULT (the readback already spoken to the worker)\n${JSON.stringify(prior)}`;
    const open = openSteps(previous, config).map((s) => `- ${s.id}: ${s.item}`);
    if (open.length) text += `\n\nSTEPS STILL OPEN\n${open.join('\n')}`;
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
