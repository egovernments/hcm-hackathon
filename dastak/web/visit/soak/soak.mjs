/* global process, console, setTimeout, setInterval, clearInterval, URL, fetch, WebSocket */
// A long visit session in headless Chrome, with the speech service, the server,
// the evidence logger and speechSynthesis faked (fakes.js). Speech stalls the
// way Chrome on Android is known to, and the test-log recorder (?log=) pauses
// speech each time it starts. Checks that every line is still spoken.
//
//   node web/visit/soak/soak.mjs [minutes=30] [web root=web]
//
// Needs Google Chrome. Not part of `npm test`: it takes as long as it says.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const minutes = Number(process.argv[2] ?? 30);
const root = path.resolve(process.argv[3] ?? path.join(here, '../..'));
const CHROME =
  process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const file = path.join(root, url.pathname === '/' ? 'index.html' : url.pathname);
  if (!file.startsWith(root) || !existsSync(file)) return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
  res.end(readFileSync(file));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://localhost:${server.address().port}`;

const profile = mkdtempSync(path.join(tmpdir(), 'dastak-soak-'));
const chrome = spawn(CHROME, [
  '--headless=new',
  '--remote-debugging-port=0',
  `--user-data-dir=${profile}`,
  '--use-fake-device-for-media-stream',
  '--use-fake-ui-for-media-stream',
  '--autoplay-policy=no-user-gesture-required',
  'about:blank',
]);
let port;
for (let i = 0; i < 100 && !port; i++) {
  await sleep(100);
  try {
    port = readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0];
  } catch {
    // not yet
  }
}
const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((resolve) => (ws.onopen = resolve));
let id = 0;
const waiting = new Map();
ws.onmessage = (event) => {
  const message = JSON.parse(event.data);
  waiting.get(message.id)?.(message);
  waiting.delete(message.id);
};
const cdp = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const n = ++id;
    waiting.set(n, (m) => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result)));
    ws.send(JSON.stringify({ id: n, method, params }));
  });
const page = async (expression) =>
  (await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true }))
    .result.value;

await cdp('Browser.grantPermissions', {
  origin,
  permissions: ['geolocation', 'audioCapture', 'videoCapture'],
});
await cdp('Emulation.setGeolocationOverride', { latitude: 12.9716, longitude: 77.5946, accuracy: 5 });
await cdp('Page.enable');
await cdp('Page.addScriptToEvaluateOnNewDocument', { source: readFileSync(path.join(here, 'fakes.js'), 'utf8') });
await cdp('Page.navigate', { url: `${origin}/?log=SOAK` });
await sleep(1500);
await page(`document.getElementById('start').click()`);
await sleep(2000);

const hear = (text) => page(`window.__hear(${JSON.stringify(text)})`);
const state = () => page(`document.getElementById('state').textContent`);
const end = Date.now() + minutes * 60_000;
let visits = 0;
let notes = 0;
const watchNote = setInterval(async () => {
  if (await page(`!document.getElementById('said-note').hidden`).catch(() => false)) notes++;
}, 1000);
/** Waits until the screen shows one of `labels`; false after `ms`. */
const until = async (labels, ms = 60_000) => {
  for (const stop = Date.now() + ms; Date.now() < stop; await sleep(250)) {
    if (labels.includes(await state())) return true;
  }
  console.log(`waited for ${labels.join(' or ')}; screen says "${await state()}"`);
  return false;
};
let stuck = 0;
while (Date.now() < end) {
  if (!(await until(['Waiting for the next door']))) stuck++;
  await hear('Dastak');
  if (!(await until(['Listening']))) stuck++;
  await hear('Three people live here and the children are well.');
  await sleep(1500);
  await hear('Dastak done');
  if (!(await until(['Listening', 'Ready to confirm']))) stuck++;
  await hear('No fever, and the pack is the orange one.');
  await sleep(1500);
  await hear('Dastak done');
  if (!(await until(['Ready to confirm']))) stuck++;
  await hear('Dastak confirm');
  if (!(await until(['Waiting for the next door']))) stuck++;
  visits++;
  if (visits % 5 === 0) {
    const s = await page(`({ asked: __soak.asked, heard: __soak.heard.length, runs: __soak.runs.length })`);
    console.log(`${new Date().toISOString().slice(11, 19)} visits ${visits}, %j`, s);
  }
}
clearInterval(watchNote);
await sleep(8000);

const soak = await page(`({ ...__soak, socket: null })`);
const said = soak.runs.flatMap((run) => run.said);
const unheard = soak.runs.flatMap((run) => run.unheard);
// Lines are split into sentences before speaking; a line played when its last sentence did.
const lastSentence = (line) => line.trim().split(/(?<=[.!?])\s+/).at(-1);
const played = new Map();
for (const sentence of soak.heard) played.set(sentence, (played.get(sentence) ?? 0) + 1);
const take = (map, key) => (map.get(key) ? (map.set(key, map.get(key) - 1), true) : false);
const marked = new Map();
for (const line of unheard) marked.set(line, (marked.get(line) ?? 0) + 1);
// Neither played nor marked on screen with a tone: lost without a trace.
const lost = said.filter((line) => !take(played, lastSentence(line)) && !take(marked, line));
const report = {
  minutes,
  visits,
  filed: soak.runs.length,
  linesAsked: said.length,
  linesMarkedUnheard: unheard.length,
  linesLostSilently: lost.length,
  stepsThatTimedOut: stuck,
  secondsWithUnheardNote: notes,
  utterancesStarted: soak.asked,
  sentencesPlayed: soak.heard.length,
  stalls: soak.stalls,
  sounds: soak.sounds,
  soundsOverSpeech: soak.soundsOverSpeech,
};
console.log(JSON.stringify(report, null, 2));
ws.close();
chrome.kill();
server.close();
await sleep(500);
rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
process.exit(lost.length === 0 && soak.runs.length === visits && soak.soundsOverSpeech === 0 ? 0 : 1);
