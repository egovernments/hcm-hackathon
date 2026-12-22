/** What the evidence logger receives. The shape is set by specs/evidence-apps-script.gs. */

export type RunKind = 'camera' | 'voice' | 'server' | 'visit';

export interface Who {
  tester: string;
  phone: string;
  testId: string;
}

export interface Audio {
  mimeType: string;
  base64: string;
}

export interface RunPayload extends Who {
  kind: RunKind;
  summary: string;
  transcript?: string;
  photos?: string[];
  audio?: Audio;
  details?: Record<string, unknown>;
}

export interface RunParts {
  kind: RunKind;
  who: Who;
  summary: string;
  transcript?: string;
  photos?: readonly (string | null | undefined)[];
  audio?: Audio | null;
  details?: Record<string, unknown>;
}

/** Empty optional parts are left out, and photos lose any `data:` prefix. */
export function buildPayload(parts: RunParts): RunPayload {
  const photos = (parts.photos ?? [])
    .filter((photo): photo is string => !!photo)
    .map((photo) => photo.replace(/^data:[^,]*,/, ''));
  const transcript = parts.transcript?.trim();
  return {
    kind: parts.kind,
    testId: parts.who.testId.trim(),
    tester: parts.who.tester.trim(),
    phone: parts.who.phone.trim(),
    // One row in the sheet, one line.
    summary: parts.summary.replace(/\s+/g, ' ').trim(),
    ...(transcript ? { transcript } : {}),
    ...(photos.length ? { photos } : {}),
    ...(parts.audio?.base64 ? { audio: parts.audio } : {}),
    ...(parts.details ? { details: parts.details } : {}),
  };
}

/** Same measure as the camera's budget: thousands of base64 characters. */
export const kb = (base64: string): number => Math.round(base64.length / 1000);

export function cameraSummary(
  frames: readonly string[],
  doorway: string | null,
  gps: { accuracyM: number } | null,
): string {
  const all = doorway ? [doorway, ...frames] : [...frames];
  const largest = all.reduce((max, photo) => Math.max(max, kb(photo)), 0);
  return [
    `${frames.length} photos${doorway ? ' + doorway' : ', no doorway'}`,
    all.length ? `largest ${largest} KB` : 'nothing to measure',
    gps ? `GPS ${Math.round(gps.accuracyM)} m` : 'no GPS',
  ].join(', ');
}

export interface Tries {
  heard: number;
  wrong: number;
}

/** `commands` are this run's, by name; `tries` is the 20-tries table. */
export function voiceSummary(commands: readonly string[], tries: Record<string, Tries> = {}): string {
  const counts = new Map<string, number>();
  for (const command of commands) counts.set(command, (counts.get(command) ?? 0) + 1);
  const heard = commands.length
    ? `${commands.length} commands heard: ${[...counts].map(([name, n]) => `${name} ×${n}`).join(', ')}`
    : 'no commands heard';
  const table = Object.entries(tries)
    .filter(([, t]) => t.heard || t.wrong)
    .map(([name, t]) => `${name} ${t.heard}/20${t.wrong ? ` (${t.wrong} wrong)` : ''}`);
  return table.length ? `${heard}. Table: ${table.join(', ')}` : heard;
}
