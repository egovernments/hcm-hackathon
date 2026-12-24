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
  const productNames = config.products.map((p) => p.name).join(' | ');
  const holdDose = config.sopScenarios
    .flatMap((s) => s.requiredActions)
    .find((step) => step.whenSickChildDosed)?.id;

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
Answer in the compact JSON form: short keys and codes only, as the schema describes. Never copy SOP wording or product details into the answer; the app already has them.
1. sc: which scenario this visit was (an id from the list above), cf: your confidence 0-1.
2. h: the household. n = head name (the first person named is the head unless said otherwise), c = member count, l = any landmark or village. p: every individual heard about, with a = age in years (fractional for infants: 18 months = 1.5), h = true for the head, g = M, F, O or T when known. c is the number of people the family states; only if no number is stated, count the people described. Never lower c to match the names given. h.fix is null unless someone explicitly corrects the number of people (for example "only three people live here"): then give the corrected count and the exact transcript words. List a person who is described but never named with n "". a is null when the age was not said.
3. d: for EVERY child under 5 (or who may be under 5, when the age was not said), one line (i = index into p[]) with status st:
   - d (delivered): today's dose was given, even if the child is sick and even if a referral was recorded afterwards. Also d when the photos clearly show the pack for this child's age band being handed over for this child AND the worker asks for the dose to be given ("please give him the dose"); neither one alone is enough;
   - rf (refused): the caregiver declined - set why in the caregiver's own words, null if no reason was said;
   - ab (absent): ONLY when someone says the child is not at home (away, at school, at a relative's house). Set aw to the exact transcript words that say so. A child who is talked about, asked about or simply not dosed is NOT absent;
   - rr (referred): the dose was held because the child is sick - set rr (${referralReasons});
   - nd (not due): the child is outside ${c.eligibility.minAgeMonths}-${c.eligibility.maxAgeMonths} months, registered only;
   - no (nothing yet): the child is at home and the transcript shows no dose given, no refusal, no referral, and there is no clear photo of the handover with the worker asking for the dose. Use it whenever none of the others is clearly said or shown; never guess an outcome to finish the visit.
   Also set rr on a d line when the worker records a referral for that sick child. Whenever rr is set, rq is the exact transcript words that record the referral; advice to visit a clinic is not a record. pk is the product actually handed over to this child (${productNames}), only if said or clearly visible in a photo, else null; never work it out from the age.
   When an adult other than the head received the doses, set to on the d line to that adult's name, null if never named. i always points at the CHILD.
4. e: for EVERY such child, one entry (s = sick, f = fever, q = SPAQ in the last month). null = not asked, or asked and not answered. s and f are separate facts: an answer to "is she well?" alone sets s and leaves f null; f is set only when fever itself is asked about and answered, or the family says it. One answer to both questions asked together ("Is he well? Any fever?" - "He is fine") sets both. Never fill s or f from the fact that a dose was given. If recent SPAQ is never mentioned and the child was dosed, record q false. Record s and f true whenever the family reports it, even if the child was dosed anyway. Vomiting a dose within 30 minutes is not "sick".
5. sop: the chosen scenario's SOP, one entry per step id above, s = c (covered), p (partial) or m (missed), based only on transcript evidence.
6. ev: proof quotes, normally empty. Add { id, q } with the exact transcript words only for: a step listed under STEPS STILL OPEN that you mark c${holdDose ? `; and step ${holdDose} when the worker says the dose was NOT given` : ''}.
7. o: the household summary: delivered if any child was dosed; else referred if any child was referred; else refused if the family refused; else closed.
8. ph: n is the number of children the photos or transcript show being given today's dose, null if it cannot be told. u is true only when photos were sent and none shows the medicine packs clearly; false when there are no photos.

HOW TO JUDGE STEPS
- A step that does not apply is covered: the health talk when nothing was delivered; eligibility questions for a child who was refused, absent, or held before any dosing.
- A step about giving today's dose, watching it or handing over tablets is covered ONLY when a child has st d. With no child dosed, mark it m.
- The step about giving and watching today's dose is p (partial) when a child's d rests on the photo of the handover and the worker asking for the dose, and no words say the child swallowed or took it. It is c only when the transcript says so.
- "Do not dose the sick child" is missed only if the transcript shows a sick or feverish child WAS dosed.
- "Record the referral" is covered only when the worker says the referral is recorded with one of the reasons. Advising the family to visit a clinic is NOT a recorded referral.
- A child who vomited within 30 minutes and was re-dosed, watched, counts as delivered.

TRANSCRIPT CAUTIONS
- Known speech recognition errors, to be read by context (quotes still copy the transcript as written):
${mishearings}
- Every app command starts with "Dastak". Plain words like "okay", "same", "done" or "new" are ordinary speech, never commands.
- Speech recognition garbles names; keep the spelling as it appears in the transcript. Record what was said, never invent names, ages or counts that were not spoken.
- The transcript may be partly in another script (for example Hindi in Devanagari). Write EVERY name and landmark in Latin letters (a to z), transliterated by sound: "सुरेश" is "Suresh". Quotes (ev, rq, aw, fix) still copy the transcript exactly as written, in its own script.

ON ROUND 2+ (a previous result is included)
The transcript holds the whole visit so far. The previous result is given in the app's long form; answer in the compact form. Keep the previous individuals in the same order with the same spellings and add new people after them. Carry forward everything that still holds and fill only what was actually said since. Never drop a person or change an earlier answer to make a problem go away. For each step listed as still open, add a sop[] entry even if it belongs to another scenario; mark it c only with the words that did it, quoted in ev.`;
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
