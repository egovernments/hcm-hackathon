import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';

// A browser's listening, moved by hand.
let ears = [];
class Ear {
  constructor() { ears.push(this); }
  start() { this.on = true; }
  stop() { this.end(); }
  abort() { this.on = false; }
  end(error) { if (!this.on) return; this.on = false; if (error) this.onerror({ error }); this.onend(); }
  say(text) { this.onresult({ results: [Object.assign([{ transcript: text }], { isFinal: true })] }); }
}
globalThis.window = { SpeechRecognition: Ear, navigator: { userAgent: 'Chrome' } };
const { createVoice, LISTEN } = await import('../public/parts/voice.js');

const listen = () => {
  const out = { heard: [], end: null };
  const voice = createVoice();
  voice.listen('en-IN', { onHeard: (w) => out.heard.push(w), onEnd: (...a) => { out.end = a; } });
  return { out, voice };
};
const wait = (ms) => mock.timers.tick(ms);
beforeEach(() => { ears = []; mock.timers.reset(); mock.timers.enable({ apis: ['setTimeout', 'Date'] }); });

test('waits for the first words, and says when there were none', () => {
  const { out } = listen();
  wait(8000);
  ears.at(-1).end('no-speech'); // the browser gives up sooner than we do
  assert.equal(out.end, null);
  assert.equal(ears.length, 2);
  wait(LISTEN.first - 8000 - 1);
  assert.equal(out.end, null);
  wait(1);
  assert.deepEqual(out.end, ['', 'silent']);
});

test('a pause to think does not end the question; the words around it are joined', () => {
  const { out } = listen();
  wait(2000);
  ears[0].say('polio campaigns');
  wait(1500);
  ears[0].end(); // the browser stops at a short pause
  wait(1500);
  ears[1].say('in Bauchi');
  assert.equal(out.heard.at(-1), 'polio campaigns in Bauchi');
  wait(LISTEN.pause - 1);
  assert.equal(out.end, null);
  wait(1);
  assert.deepEqual(out.end, ['polio campaigns in Bauchi', '']);
});

test('stops at once when asked, and never listens for ever', () => {
  const one = listen();
  ears[0].say('malaria');
  one.voice.done();
  assert.deepEqual(one.out.end, ['malaria', '']);
  assert.equal(one.voice.listening, false);

  const two = listen();
  for (let ms = 0; ms < LISTEN.most; ms += 3000) { if (!two.out.end) ears.at(-1).say('and'); wait(3000); }
  assert.ok(two.out.end);
});

test('a blocked microphone is told straight away, and a dropped one tells nothing', () => {
  const { out } = listen();
  ears[0].end('not-allowed');
  assert.deepEqual(out.end, ['', 'blocked']);
  assert.equal(ears.length, 1);

  const { out: gone, voice } = listen();
  voice.drop();
  wait(LISTEN.most);
  assert.equal(gone.end, null);
});

test('a browser that stops at once is not started again and again', () => {
  const { out } = listen();
  ears[0].end();
  assert.equal(ears.length, 1);
  assert.deepEqual(out.end, ['', '']);
});
