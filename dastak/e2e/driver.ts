/**
 * One phone: headless Chrome on the visit page, with a fake camera, a fixed
 * GPS point, the shim's microphone and earphone, and a record of every call
 * the page makes to the server.
 */
import fs from 'node:fs';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { speech, type Speaker } from './media.ts';
import { endpointOf, rewriteBody, type Endpoint } from './rewrite.ts';
import { installShim } from './shim.ts';

export interface Gps {
  lat: number;
  lng: number;
}

export interface Said {
  at: number;
  text: string;
}

export interface Exchange {
  endpoint: Endpoint;
  at: number;
  /** What the page sent, before the harness added the worker id and name prefix. */
  sent: unknown;
  status: number | null;
  body: unknown;
}

interface Probe {
  said: Said[];
  states: { at: number; state: string }[];
  speaking: boolean;
  playing: boolean;
  playedUntil: number;
  quietSince: number;
}

/** Milliseconds of "speech" per character: below web/voice's watchdog (90). */
const MS_PER_CHAR = 55;
/** States where the page is working and will speak again on its own. */
const BUSY = new Set(['Starting', 'Checking the door', 'Checking the visit', 'Reading back', 'Saving', 'Skipping']);

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export interface PhoneOptions {
  baseUrl: string;
  gps: Gps;
  cameraClip: string;
  audioDir: string;
  headless?: boolean;
}

export class Phone {
  readonly exchanges: Exchange[] = [];
  readonly problems: string[] = [];
  /** The voice line: each socket's open and close, and any message type that is not a transcript. Never text. */
  readonly sockets: { at: number; event: string }[] = [];
  /** Test-log uploads (opened with ?log): when, and the JSON sent. */
  readonly uploads: { at: number; body: string }[] = [];
  private readonly browser: Browser;
  private readonly context: BrowserContext;
  readonly page: Page;
  private readonly options: PhoneOptions;

  private constructor(browser: Browser, context: BrowserContext, page: Page, options: PhoneOptions) {
    this.browser = browser;
    this.context = context;
    this.page = page;
    this.options = options;
  }

  static async open(options: PhoneOptions): Promise<Phone> {
    const browser = await chromium.launch({
      channel: 'chrome',
      headless: options.headless ?? true,
      args: [
        '--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream',
        `--use-file-for-fake-video-capture=${options.cameraClip}`,
        '--autoplay-policy=no-user-gesture-required',
      ],
    });
    const context = await browser.newContext({
      geolocation: { latitude: options.gps.lat, longitude: options.gps.lng, accuracy: 8 },
      permissions: ['camera', 'microphone', 'geolocation'],
      viewport: { width: 400, height: 800 },
    });
    await context.addInitScript(installShim, MS_PER_CHAR);
    const page = await context.newPage();
    const phone = new Phone(browser, context, page, options);
    await phone.watch();
    return phone;
  }

  private async watch(): Promise<void> {
    await this.page.route('**/api/**', async (route) => {
      const request = route.request();
      const endpoint = endpointOf(request.url());
      if (!endpoint || request.method() !== 'POST') return route.continue();
      let sent: unknown;
      try {
        sent = JSON.parse(request.postData() ?? 'null');
      } catch {
        return route.continue();
      }
      const exchange: Exchange = { endpoint, at: Date.now(), sent, status: null, body: null };
      this.exchanges.push(exchange);
      try {
        const response = await route.fetch({ postData: JSON.stringify(rewriteBody(endpoint, sent)) });
        exchange.status = response.status();
        const text = await response.text();
        try {
          exchange.body = JSON.parse(text);
        } catch {
          exchange.body = null;
        }
        if (response.status() === 429) this.problems.push(`429 from ${endpoint}`);
        await route.fulfill({ response, body: text });
      } catch (error) {
        this.problems.push(`${endpoint} request failed: ${(error as Error).name}`);
        await route.abort().catch(() => {});
      }
    });
    this.page.on('response', (response) => {
      if (response.url().endsWith('/api/voice/token') && response.status() !== 200) {
        this.problems.push(`voice token ${response.status()}`);
      }
    });
    this.page.on('websocket', (socket) => {
      if (!/elevenlabs/.test(socket.url())) return;
      const note = (event: string) => this.sockets.push({ at: Date.now(), event });
      note('open');
      const seen = new Set<string>();
      socket.on('framereceived', ({ payload }) => {
        if (typeof payload !== 'string') return;
        const type = /"message_type"\s*:\s*"([a-z_]+)"/.exec(payload)?.[1] ?? 'unknown';
        if (/transcript/.test(type) || seen.has(type)) return;
        seen.add(type);
        note(`message ${type}`);
      });
      socket.on('socketerror', () => note('socket error'));
      socket.on('close', () => note('close'));
    });
    const site = new URL(this.options.baseUrl).origin;
    this.page.on('request', (request) => {
      if (request.method() !== 'POST' || new URL(request.url()).origin === site) return;
      const body = request.postData() ?? '';
      if (body.includes('"testId"')) this.uploads.push({ at: Date.now(), body });
    });
    this.page.on('pageerror', (error) => this.problems.push(`page error: ${error.name}`));
  }

  /** Opens the page (with ?log=<id> when given) and taps Start; resolves once "Dastak ready" has been said. */
  async start(log?: string): Promise<void> {
    const url = new URL('/', this.options.baseUrl);
    if (log) url.searchParams.set('log', log);
    await this.page.goto(url.href);
    await this.page.locator('#start:not([disabled])').click();
    await this.waitFor(() => this.saidSince(0).then((s) => s.some((l) => /Dastak ready/.test(l.text))), 30_000);
    await this.waitQuiet();
  }

  async setGps(gps: Gps): Promise<void> {
    await this.context.setGeolocation({ latitude: gps.lat, longitude: gps.lng, accuracy: 8 });
  }

  private probe(): Promise<Probe> {
    return this.page.evaluate(() => (window as unknown as { __e2e: Probe }).__e2e);
  }

  async saidSince(at: number): Promise<Said[]> {
    return (await this.probe()).said.filter((s) => s.at >= at);
  }

  async state(): Promise<string> {
    return (await this.page.locator('#state').textContent()) ?? '';
  }

  async heard(): Promise<string> {
    return (await this.page.locator('#heard').textContent()) ?? '';
  }

  private async waitFor(test: () => Promise<boolean>, ms: number): Promise<boolean> {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      if (await test()) return true;
      await sleep(200);
    }
    return false;
  }

  /** Until the earphone has been silent for `quietMs` and the page is not mid-task. */
  async waitQuiet(quietMs = 1500, ms = 150_000): Promise<boolean> {
    return this.waitFor(async () => {
      const probe = await this.probe();
      if (probe.speaking || probe.playing || Date.now() - probe.quietSince < quietMs) return false;
      return !BUSY.has(await this.state());
    }, ms);
  }

  /** Speaks one line into the microphone once the earphone is quiet; returns when it has been played. */
  async say(speaker: Speaker, text: string): Promise<number> {
    await this.waitQuiet(900);
    const wav = fs.readFileSync(speech(this.options.audioDir, speaker, text)).toString('base64');
    await this.page.evaluate((b64) => (window as unknown as { __e2ePlay: (w: string) => Promise<number> }).__e2ePlay(b64), wav);
    return (await this.probe()).playedUntil;
  }

  /**
   * A command, said by the worker. Waits for the page to react (a line or a
   * state change), then for it to finish. `lines` is what was said after it.
   */
  async command(text: string, reactMs = 20_000): Promise<{ endedAt: number; lines: Said[]; reacted: boolean }> {
    const before = await this.state();
    const endedAt = await this.say('worker', text);
    const reacted = await this.waitFor(
      async () => (await this.saidSince(endedAt)).length > 0 || (await this.state()) !== before,
      reactMs,
    );
    await this.waitQuiet();
    return { endedAt, lines: await this.saidSince(endedAt), reacted };
  }

  async states(): Promise<Probe['states']> {
    return (await this.probe()).states;
  }

  async close(): Promise<void> {
    await this.context.close().catch(() => {});
    await this.browser.close().catch(() => {});
  }
}
