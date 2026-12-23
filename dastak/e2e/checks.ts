/**
 * What the back office sees: the HCM check API (did the records land in HCM?)
 * and the supervisor API (flags, the map door, the revisit list).
 *
 * Errors carry the step and the HTTP status only, never a body.
 */
import type { Secrets } from './env.ts';

export interface CheckedRef {
  clientReferenceId: string;
  found: boolean;
  hcmId: string | null;
  status?: string;
}

export interface CheckedVisit {
  visitId: string;
  time: string;
  kind: 'visit' | 'skip';
  scenario: string | null;
  allFound: boolean;
  entities: Record<string, { lookupFailed: boolean; records: CheckedRef[] }>;
}

export interface DoorCard {
  visitId: string;
  shortId: string;
  kind: 'visit' | 'skip';
  workerId: string;
  status: string;
  flags: { code: string; severity: string; words: string }[];
  children: { number: number; age: string; status: string }[];
  lat: number | null;
  lng: number | null;
  hcmHouseholdId: string | null;
}

export interface SupervisorView {
  /** The card on the Live list, when the visit is flagged. */
  live: DoorCard | null;
  /** The door on the Map tab. */
  door: DoorCard | null;
  /** The revisit list entry that names this visit's short id, if any. */
  revisit: { title: string; place: string | null; points: { words: string }[] } | null;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class BackOffice {
  private cookie = '';
  private readonly baseUrl: string;
  private readonly secrets: Secrets;

  constructor(baseUrl: string, secrets: Secrets) {
    this.baseUrl = baseUrl;
    this.secrets = secrets;
  }

  private url(path: string): string {
    return new URL(path, this.baseUrl).href;
  }

  async login(): Promise<void> {
    const response = await fetch(this.url('/hcm-check/login'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: this.secrets.checkPassword }),
    });
    if (response.status !== 204) throw new Error(`hcm-check login: HTTP ${response.status}`);
    this.cookie = (response.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  }

  private async getJson(path: string, headers: Record<string, string>, step: string): Promise<unknown> {
    const response = await fetch(this.url(path), { headers });
    if (response.status !== 200) throw new Error(`${step}: HTTP ${response.status}`);
    return response.json();
  }

  async hcmVisits(limit = 100): Promise<CheckedVisit[]> {
    if (!this.cookie) await this.login();
    const body = (await this.getJson(`/api/debug/hcm-check?limit=${limit}`, { cookie: this.cookie }, 'hcm-check')) as {
      visits: CheckedVisit[];
    };
    return body.visits;
  }

  /** The visit's HCM check, retried while HCM catches up; null when it never appears. */
  async hcmVisit(visitId: string, waitMs = 45_000): Promise<CheckedVisit | null> {
    const until = Date.now() + waitMs;
    let last: CheckedVisit | null = null;
    while (Date.now() < until) {
      last = (await this.hcmVisits()).find((v) => v.visitId === visitId) ?? null;
      if (last?.allFound) return last;
      await sleep(5000);
    }
    return last;
  }

  /** HCM's own rows for one entity, as the check page's raw tab shows them. */
  async hcmRaw(entity: string, limit = 200): Promise<{ total: number; rows: Record<string, unknown>[] }> {
    if (!this.cookie) await this.login();
    return (await this.getJson(`/api/debug/hcm-raw?entity=${entity}&limit=${limit}`, { cookie: this.cookie }, 'hcm-raw')) as {
      total: number;
      rows: Record<string, unknown>[];
    };
  }

  private supervisor(path: string): Promise<unknown> {
    return this.getJson(path, { 'x-supervisor-passcode': this.secrets.supervisorPasscode }, `supervisor ${path}`);
  }

  async supervisorView(visitId: string): Promise<SupervisorView> {
    const live = (await this.supervisor('/api/supervisor/live')) as {
      items: DoorCard[];
      revisit: { items: SupervisorView['revisit'][] };
    };
    const day = (await this.supervisor('/api/supervisor/day')) as { doors: DoorCard[] };
    const card = live.items.find((c) => c.visitId === visitId) ?? null;
    const door = day.doors.find((c) => c.visitId === visitId) ?? null;
    const shortId = (card ?? door)?.shortId ?? visitId.slice(0, 8);
    const revisit = live.revisit.items.find((item) => item?.title.includes(shortId)) ?? null;
    return { live: card, door, revisit };
  }
}
