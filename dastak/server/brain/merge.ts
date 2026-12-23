/**
 * What may change between rounds. A blocking gap closes only when the
 * transcript supplies what it asked for, never by a later reading that drops a
 * person, lowers the count or forgets that a child was sick.
 */

import type { VisitResult } from '../../contracts';
import type { BrainTenantConfig, SopStep } from './config';
import type { RawIndividual, RawModelResult } from './schema';
import { nameInOtherScript } from './latin';
import { numberWord } from './wording';

export function normWords(s: string): string {
  return s.toLowerCase().replace(/[^\p{L}\p{M}\p{N}. ]/gu, ' ').replace(/\.(?!\d)/g, ' ').replace(/\s+/g, ' ').trim();
}

const hasPhrase = (text: string, phrase: string) =>
  phrase !== '' && ` ${text} `.includes(` ${phrase} `);

/** True when `quote` was really said. */
export function quoted(transcript: string, quote: string): boolean {
  const q = normWords(quote);
  return q.length >= 3 && hasPhrase(normWords(transcript), q);
}

const nameSaid = (words: string, name: string) => hasPhrase(words, normWords(name).split(' ')[0] ?? '');

const hasNumber = (words: string, n: number) =>
  hasPhrase(words, String(n)) || hasPhrase(words, numberWord(n));

function ageSaid(words: string, years: number): boolean {
  if (hasNumber(words, Math.round(years * 12))) return true;
  const whole = Math.floor(years);
  if (years === whole) return hasNumber(words, whole);
  return years - whole === 0.5 && hasNumber(words, whole) && hasPhrase(words, 'half');
}

/** A count the family or worker explicitly corrected, checked against what was said. */
function correctedCount(raw: RawModelResult, transcript: string): number | null {
  const c = raw.household.memberCountCorrection;
  if (!c || c.count < 1 || !quoted(transcript, c.quote)) return null;
  const q = normWords(c.quote);
  const ok =
    /\b(only|actually|sorry|correction|mistake|wrong|not)\b/.test(q) &&
    /\b(people|persons?|members?|of us|live|lives|stay|stays)\b/.test(q) &&
    !/\b(child|children|kids?)\b/.test(q) &&
    hasNumber(q, c.count);
  return ok ? c.count : null;
}

/** Pair each previous individual with one in the new reading, or none. */
function matchIndividuals(before: VisitResult['individuals'], now: RawIndividual[]) {
  const matched = new Map<number, number>();
  const used = new Set<number>();
  const pair = (p: number, n: number) => {
    matched.set(p, n);
    used.add(n);
  };
  before.forEach((prior, p) => {
    const name = normWords(prior.name);
    const n = now.findIndex((c, i) => !used.has(i) && name !== '' && normWords(c.name) === name);
    if (n >= 0) pair(p, n);
  });
  before.forEach((prior, p) => {
    if (matched.has(p)) return;
    const here = now[p];
    // Same place in the list: an unnamed person now named, or a corrected spelling.
    const sameSlot =
      here && !used.has(p) && (!prior.name || !here.name || (prior.age ?? -1) === here.ageYears);
    if (sameSlot) return pair(p, p);
    if (!prior.name) {
      const n = now.findIndex((_, i) => !used.has(i));
      if (n >= 0) pair(p, n);
    }
  });
  return matched;
}

/** True when the worker has said, in words, that the dose was not given. */
export function saidNotGiven(raw: RawModelResult, config: BrainTenantConfig, transcript: string): boolean {
  const holdDose = config.sopScenarios
    .flatMap((s) => s.requiredActions)
    .find((step) => step.whenSickChildDosed);
  const report = raw.sop.find((s) => s.id === holdDose?.id);
  if (report?.status !== 'covered' || !quoted(transcript, report.quote)) return false;
  const q = normWords(report.quote);
  return /\b(not|never|didn t|haven t)\b/.test(q) && /\b(give|gave|given|dose|medicine)\b/.test(q);
}

export function mergeWithPrevious(
  raw: RawModelResult,
  previous: VisitResult | undefined,
  transcript: string,
  config: BrainTenantConfig,
): RawModelResult {
  const words = normWords(transcript);
  const correction = correctedCount(raw, transcript);
  const before = previous?.individuals ?? [];
  const known = new Set(before.map((p) => normWords(p.name)).filter(Boolean));
  // A name the recogniser wrote in another script is matched by its sound.
  const said = (name: string) => nameSaid(words, name) || nameInOtherScript(transcript, name);
  const heard = (name: string) => known.has(normWords(name)) || said(name);

  let individuals: RawIndividual[] = raw.individuals.map((p) => ({
    ...p,
    name: heard(p.name) ? p.name : '',
  }));

  const matched = matchIndividuals(before, individuals);
  before.forEach((prior, p) => {
    const n = matched.get(p);
    if (n === undefined) {
      if (correction !== null) return;
      matched.set(p, individuals.length);
      individuals.push({
        name: prior.name,
        isHead: prior.isHead,
        ageYears: prior.age ?? null,
        gender: prior.gender ?? null,
        relationship: prior.relationship ?? null,
      });
      return;
    }
    const now = individuals[n]!;
    const newAge = prior.age === undefined && now.ageYears !== null;
    individuals[n] = {
      ...now,
      name: now.name || prior.name,
      ageYears: newAge && !ageSaid(words, now.ageYears!) ? null : (now.ageYears ?? prior.age ?? null),
      gender: now.gender ?? prior.gender ?? null,
      relationship: now.relationship ?? prior.relationship ?? null,
    };
  });

  const delivery = raw.delivery.map((line) => ({
    ...line,
    recipientName:
      line.recipientName && said(line.recipientName) ? line.recipientName : null,
  }));
  for (const old of previous?.delivery ?? []) {
    const index = matched.get(old.individualIndex);
    if (index === undefined) continue;
    const line = delivery.find((d) => d.individualIndex === index);
    if (!line) {
      delivery.push({
        absentQuote: null,
        referralQuote: null,
        packGiven: old.packGiven ?? null,
        individualIndex: index,
        product: old.product,
        status: old.status,
        referralReason: old.referralReason ?? null,
        refusalReason: old.refusalReason ?? null,
        recipientName: old.recipientName ?? null,
      });
      continue;
    }
    line.packGiven ??= old.packGiven ?? null;
    line.refusalReason ??= old.refusalReason ?? null;
    line.recipientName ??= old.recipientName ?? null;
  }

  // Absent only on the transcript's word that the child is not at home. Without
  // it the child is taken as present with nothing said yet, which blocks.
  for (const line of delivery) {
    if (line.status !== 'absent' || quoted(transcript, line.absentQuote ?? '')) continue;
    const wasAbsent = (previous?.delivery ?? []).some(
      (old) => old.status === 'absent' && matched.get(old.individualIndex) === line.individualIndex,
    );
    if (!wasAbsent) line.status = 'pending';
  }

  const eligibility = raw.eligibility.map((e) => ({ ...e }));
  for (const old of previous?.eligibility ?? []) {
    const index = matched.get(old.individualIndex);
    if (index === undefined) continue;
    const now = eligibility.find((e) => e.individualIndex === index);
    if (!now) {
      eligibility.push({ ...old, individualIndex: index });
      continue;
    }
    now.sick = old.sick || (now.sick ?? old.sick);
    now.fever = old.fever || (now.fever ?? old.fever);
    now.spaqRecently ??= old.spaqRecently;
  }

  const isSick = (i: number) =>
    eligibility.some((e) => e.individualIndex === i && (e.sick || e.fever));

  // A dose given to a sick child stays given: a referral is added to it, never in its place.
  const notGiven = saidNotGiven(raw, config, transcript);
  for (const old of previous?.delivery ?? []) {
    const index = matched.get(old.individualIndex);
    const line = delivery.find((d) => d.individualIndex === index);
    if (!line || old.status !== 'delivered' || line.status === 'delivered') continue;
    if (notGiven || !isSick(line.individualIndex)) continue;
    line.status = 'delivered';
    line.product = old.product;
    line.packGiven = old.packGiven ?? null;
  }

  // A referral on a dosed child counts only if it was said. "Child sick" also needs a sick child.
  for (const line of delivery) {
    if (line.status !== 'delivered') continue;
    const q = normWords(line.referralQuote ?? '');
    const said = quoted(transcript, line.referralQuote ?? '') && /\brefer/.test(q);
    const recorded =
      line.referralReason === 'child_sick'
        ? said && isSick(line.individualIndex)
        : // "If she vomits, refer her" is advice to the family, not a referral.
          said && !/\b(if|not|never|don t|won t)\b/.test(q);
    if (!recorded) line.referralReason = null;
  }
  for (const old of previous?.delivery ?? []) {
    const index = matched.get(old.individualIndex);
    const line = delivery.find((d) => d.individualIndex === index);
    if (line) line.referralReason ??= old.referralReason ?? null;
  }

  let memberCount =
    correction ??
    Math.max(
      raw.household.memberCount,
      previous?.household.memberCount ?? 0,
      individuals.length,
    );

  // A corrected count removes people who were only ever a number, never a named one.
  const keep = individuals.map(() => true);
  for (let i = individuals.length - 1, extra = individuals.length - memberCount; extra > 0 && i >= 0; i--) {
    if (!individuals[i]!.name) {
      keep[i] = false;
      extra--;
    }
  }
  const moved = new Map<number, number>();
  individuals = individuals.filter((_, i) => keep[i] && (moved.set(i, moved.size), true));
  memberCount = Math.max(memberCount, individuals.length);
  const reindex = <T extends { individualIndex: number }>(lines: T[]) =>
    lines.flatMap((l) => {
      const index = moved.get(l.individualIndex);
      return index === undefined ? [] : [{ ...l, individualIndex: index }];
    });

  const headName = raw.household.headName;
  return {
    ...raw,
    household: {
      ...raw.household,
      headName: (heard(headName) ? headName : '') || previous?.household.headName || '',
      memberCount,
    },
    individuals,
    delivery: reindex(delivery),
    eligibility: reindex(eligibility),
  };
}

/** Blocking steps the previous round left open, whatever scenario they came from. */
export function openSteps(previous: VisitResult | undefined, config: BrainTenantConfig): SopStep[] {
  const open = new Set(
    (previous?.sop ?? []).filter((s) => s.status !== 'covered').map((s) => s.item),
  );
  return config.sopScenarios
    .flatMap((s) => [...s.requiredActions, ...s.messages])
    .filter((step) => step.ifMissed === 'blocking' && open.has(step.item));
}

/**
 * Children whose fever answer the visit still needs: every child under five
 * who is at home and not refused or referred. `children` is every child known.
 */
export function feverNeeded(raw: RawModelResult, children: number[]): number[] {
  const exempt = new Set(
    raw.delivery
      .filter((d) => d.status !== 'delivered' && d.status !== 'pending')
      .map((d) => d.individualIndex),
  );
  return children.filter((i) => !exempt.has(i));
}

/** Of those, the ones whose fever is unknown: not asked, or asked and not answered. */
export function feverUnknown(raw: RawModelResult, children: number[]): number[] {
  return feverNeeded(raw, children).filter(
    (i) => !raw.eligibility.some((e) => e.individualIndex === i && e.fever !== null),
  );
}

/** Whether the merged visit now holds what an open step was asking for. */
export function stepSupplied(step: SopStep, raw: RawModelResult, transcript: string): boolean {
  const report = raw.sop.find((s) => s.id === step.id);
  if (step.needs === 'eligibility') {
    // Nobody left to ask about, or the answer was really said.
    const children = [...new Set([...raw.delivery, ...raw.eligibility].map((l) => l.individualIndex))];
    if (feverNeeded(raw, children).length === 0) return true;
    if (feverUnknown(raw, children).length > 0) return false;
  }
  if (report?.status !== 'covered' || !quoted(transcript, report.quote)) return false;

  const lines = (status: string) => raw.delivery.filter((d) => d.status === status);
  if (step.needs === 'referral') return lines('referred').every((d) => d.referralReason);
  if (step.needs === 'refusalReason') return lines('refused').every((d) => d.refusalReason);
  if (step.needs === 'recipientName') {
    const dosed = lines('delivered');
    return dosed.length === 0 || dosed.some((d) => d.recipientName);
  }
  return true;
}
