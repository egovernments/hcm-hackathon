import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DEFAULT_GATE } from '../gate.js';
import {
  CONNECT_TIMEOUT_MS,
  DEFAULT_GUARDS,
  ElevenLabsVoiceEngine,
  describeGuards,
  QUIET_RECONNECT_MS,
  RETRY_MS,
  SCORES_WAIT_MS,
  SETTLE_MS,
  SILENT_SERVER_MS,
  SPOKEN,
} from '../elevenlabs.js';
import { SOUND_GAP_MS, TICK_EVERY_MS, TICK_FIRST_MS, soundMs } from '../sounds.js';

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

/** The words of `text` as the server scores them, spaces between. */
const scored = (text, logprob) =>
  text
    .split(' ')
    .flatMap((word, i) => [
      ...(i ? [{ text: ' ', type: 'spacing', start: i, end: i, logprob: 0 }] : []),
      { text: word, type: 'word', start: i, end: i + 1, logprob },
    ]);

function fakeEnv() {
  const env = {
    tokens: 0,
    sockets: [],
    said: [],
    finish: [],
    hushed: 0,
    micClosed: 0,
    mics: 0,
    failTokens: null,
    micError: null,
    async fetchToken() {
      if (env.failTokens) throw env.failTokens;
      return { token: `token-${++env.tokens}`, keyTerms: ['Dastak', 'Dastak done'] };
    },
    openSocket(url, handlers) {
      const socket = {
        url,
        handlers,
        sent: [],
        closed: false,
        send: (data) => socket.sent.push(JSON.parse(data)),
        close: () => (socket.closed = true),
        // What the server sends.
        receive: (message_type, more = {}) =>
          handlers.message(JSON.stringify({ message_type, ...more })),
        ready: () => socket.receive('session_started', { session_id: 's', config: {} }),
        // As the server sends it: the text, then the same text scored word by word.
        commit: (text, logprob = -0.4) => {
          socket.receive('committed_transcript', { text });
          socket.receive('committed_transcript_with_timestamps', { text, words: scored(text, logprob) });
        },
        commitPlain: (text) => socket.receive('committed_transcript', { text }),
        drop: () => handlers.closed(),
      };
      env.sockets.push(socket);
      return socket;
    },
    async openMic(onAudio, onLost) {
      if (env.micError) throw env.micError;
      env.mics++;
      env.audio = (pcm = new Int16Array(1600).fill(1000)) => onAudio(pcm);
      env.loseMic = onLost;
      return { description: 'fake mic', close: () => env.micClosed++ };
    },
    /** `[time, what]`: `start:<line>`, `end:<line>`, `sound:<kind>`, by the fake clock. */
    events: [],
    say(text) {
      env.said.push(text);
      env.events.push([Date.now(), `start:${text}`]);
      return new Promise((resolve) =>
        env.finish.push((spoken) => {
          env.events.push([Date.now(), `end:${text}`]);
          resolve(spoken);
        }),
      );
    },
    hush() {
      env.hushed++;
      env.finish.splice(0).forEach((resolve) => resolve());
    },
    tone: () => {},
    sound(kind) {
      env.events.push([Date.now(), `sound:${kind}`]);
      return soundMs(kind);
    },
    onMediaKey(press) {
      env.press = press;
      return () => (env.press = null);
    },
    unlock: () => {},
  };
  return env;
}

/**
 * Most tests feed a steady tone, which the voice gate would rightly silence as
 * room noise, so it is off unless a test asks for it.
 */
async function listening(t, guards = { gate: false }) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_000_000 });
  t.mock.method(console, 'warn', () => {});
  t.mock.method(console, 'info', () => {});
  const env = fakeEnv();
  const engine = new ElevenLabsVoiceEngine(env, guards);
  const seen = { commands: [], errors: [], transcripts: [], statuses: [], order: [] };
  engine.on('command', (c) => (seen.commands.push(c), seen.order.push(c)));
  engine.on('transcript', (text) => (seen.transcripts.push(text), seen.order.push(text)));
  engine.on('error', (e) => seen.errors.push(e));
  engine.on('status', (s) => seen.statuses.push(s));
  const started = engine.start();
  await flush();
  env.sockets[0].ready();
  assert.equal(await started, true);
  t.after(() => engine.stop());
  return { env, engine, seen, socket: env.sockets[0] };
}

/** Advance time while the mic and server keep talking, as they do on a live line. */
async function run(t, env, ms) {
  for (let done = 0; done < ms; done += 100) {
    t.mock.timers.tick(100);
    env.audio();
    const socket = env.sockets.at(-1);
    if (!socket.closed) socket.receive('warning', { warning: 'keepalive' });
    await flush();
  }
}

const decode = (message) => new Int16Array(Uint8Array.from(Buffer.from(message.audio_base_64, 'base64')).buffer);

test('connects with a token, the key terms and Indian English', async (t) => {
  const { env, socket, seen } = await listening(t);
  const url = new URL(socket.url);
  assert.equal(url.origin + url.pathname, 'wss://api.elevenlabs.io/v1/speech-to-text/realtime');
  assert.equal(url.searchParams.get('model_id'), 'scribe_v3_live');
  assert.equal(url.searchParams.get('token'), 'token-1');
  assert.equal(url.searchParams.get('audio_format'), 'pcm_16000');
  assert.equal(url.searchParams.get('language_code'), 'en');
  assert.equal(url.searchParams.get('commit_strategy'), 'vad');
  assert.deepEqual(url.searchParams.getAll('keyterms'), ['Dastak', 'Dastak done']);
  assert.deepEqual(seen.statuses, ['connecting', 'listening']);

  env.audio();
  const [chunk] = socket.sent;
  assert.equal(chunk.message_type, 'input_audio_chunk');
  assert.equal(chunk.sample_rate, 16000);
  assert.equal(chunk.commit, false);
  assert.equal(decode(chunk)[0], 1000);
});

test('commands in committed text come out in order and are stripped', async (t) => {
  const { socket, seen, engine } = await listening(t);
  socket.commit('Keep the pack. Dastak done.');
  assert.deepEqual(seen.order, ['Keep the pack.', 'dastak_done']);
  assert.equal(engine.transcript, 'Keep the pack.');
});

test('a command in a partial fires at once, and its commit does not repeat it', async (t) => {
  const { env, socket, seen, engine } = await listening(t);
  socket.receive('partial_transcript', { text: 'Keep the pack. Dastak' });
  assert.deepEqual(seen.commands, []);
  socket.receive('partial_transcript', { text: 'Keep the pack. Dastak done.' });
  assert.deepEqual(seen.order, ['Keep the pack.', 'dastak_done'], 'no wait for the server to end the segment');
  // Noise keeps the segment open; the worker carries on talking.
  socket.receive('partial_transcript', { text: 'Keep the pack. Dastak done. The mother says' });
  await run(t, env, 5000);
  socket.commit('Keep the pack. Dastak done. The mother says he is well.');
  assert.deepEqual(seen.commands, ['dastak_done']);
  assert.equal(engine.transcript, 'Keep the pack. The mother says he is well.');
});

test('a bare "Dastak" in a partial fires once it settles, inside 1.5 s', async (t) => {
  const { env, socket, seen } = await listening(t);
  const saidAt = Date.now();
  socket.receive('partial_transcript', { text: 'Dastak' });
  let firedAt;
  for (let waited = 0; waited < 3000; waited += 100) {
    await run(t, env, 100);
    if (seen.commands.length) {
      firedAt = Date.now();
      break;
    }
  }
  assert.deepEqual(seen.commands, ['dastak']);
  assert.ok(firedAt - saidAt >= SETTLE_MS, 'waits for a possible "done"');
  assert.ok(firedAt - saidAt <= 1500, `${firedAt - saidAt} ms`);
  socket.commit('Dastak.');
  assert.deepEqual(seen.commands, ['dastak']);
});

test('a bare "Dastak" followed by more words fires without waiting', async (t) => {
  const { socket, seen } = await listening(t);
  socket.receive('partial_transcript', { text: 'Dastak. Namaste' });
  assert.deepEqual(seen.commands, []);
  socket.receive('partial_transcript', { text: 'Dastak. Namaste, who lives' });
  assert.deepEqual(seen.commands, ['dastak']);
});

test('a command in a partial that is never committed is acted on once', async (t) => {
  const { env, socket, seen, engine } = await listening(t);
  socket.receive('partial_transcript', { text: 'All given. Dastak done. Next the mother' });
  socket.drop();
  assert.deepEqual(seen.commands, ['dastak_done']);
  assert.equal(engine.transcript, 'All given. Next the mother');
  await run(t, env, RETRY_MS[0]);
  env.sockets[1].ready();
  env.sockets[1].commit('Dastak skip.');
  assert.deepEqual(seen.commands, ['dastak_done', 'dastak_skip']);
});

test('a listener that clears the transcript at "dastak" keeps what follows', async (t) => {
  const { socket, engine } = await listening(t);
  socket.commit('Chatter from the last door.');
  engine.on('command', (c) => c === 'dastak' && engine.clearTranscript());
  socket.commit('Dastak. Namaste, who lives here?');
  assert.equal(engine.transcript, 'Namaste, who lives here?');
});

test('the same holds when "dastak" comes from a partial', async (t) => {
  const { socket, engine } = await listening(t);
  engine.on('command', (c) => c === 'dastak' && engine.clearTranscript());
  socket.receive('partial_transcript', { text: 'Chatter from the last door. Dastak. Namaste, who' });
  socket.commit('Chatter from the last door. Dastak. Namaste, who lives here?');
  assert.equal(engine.transcript, 'Namaste, who lives here?');
});

// --- Idling between visits. ---

/** What a listener outside the engine sees while it idles. */
function overhear(engine) {
  const shown = [];
  engine.on('heard', (text) => shown.push(text));
  engine.on('partial', (text) => text && shown.push(text));
  return shown;
}

test('while idling, words, partials and every command but "Dastak" are dropped', async (t) => {
  const { socket, engine, seen } = await listening(t);
  socket.commit('From the last door.');
  engine.idle();
  assert.equal(engine.transcript, '', 'the closed visit is dropped');
  const shown = overhear(engine);
  socket.receive('partial_transcript', { text: 'Ravi Menon has a' });
  socket.commit('Ravi Menon has a fever. Dastak done.');
  socket.commit('Dastak confirm. Dastak cancel.');
  assert.deepEqual(shown, []);
  assert.deepEqual(seen.commands, []);
  assert.deepEqual(seen.transcripts, ['From the last door.']);
  assert.equal(engine.transcript, '');
  assert.equal(engine.idling, true);
});

test('"Dastak" ends idling: words after it are kept and shown, words before it are not', async (t) => {
  const { socket, engine, seen } = await listening(t);
  engine.idle();
  const shown = overhear(engine);
  socket.commit('Ravi Menon has a fever. Dastak, who lives here?');
  assert.deepEqual(seen.commands, ['dastak']);
  assert.equal(engine.idling, false);
  assert.equal(engine.transcript, 'who lives here?');
  assert.deepEqual(shown, ['Dastak who lives here?']);
});

test('the same holds when "Dastak" fires from a partial', async (t) => {
  const { socket, engine, seen } = await listening(t);
  engine.idle();
  const shown = overhear(engine);
  socket.receive('partial_transcript', { text: 'Ravi Menon has a fever. Dastak. Namaste, who' });
  assert.deepEqual(seen.commands, ['dastak']);
  socket.commit('Ravi Menon has a fever. Dastak. Namaste, who lives here?');
  assert.equal(engine.transcript, 'Namaste, who lives here?');
  assert.ok(shown.every((text) => !text.includes('fever')), JSON.stringify(shown));
  assert.deepEqual(shown.at(-1), 'Dastak Namaste, who lives here?');
});

test('with the confidence guard, words heard while idling are not held for scores into the next visit', async (t) => {
  const { env, socket, engine } = await listening(t, { gate: false, confidence: true });
  engine.idle();
  // No scores yet: before the fix this waited, and was kept once "Dastak" had cleared the buffer.
  socket.commitPlain('Ravi Menon has had a fever since Monday.');
  socket.receive('partial_transcript', { text: 'Dastak. Namaste, who' });
  // The worker is still talking when the wait for scores runs out.
  await run(t, env, SCORES_WAIT_MS + 200);
  socket.commit('Dastak. Namaste, who lives here?');
  assert.equal(engine.transcript, 'Namaste, who lives here?');
});

test('messages are spoken one at a time, in the order asked', async (t) => {
  const { env, engine } = await listening(t);
  const finished = [];
  for (const text of ['one', 'two', 'three']) engine.speak(text).then(() => finished.push(text));
  await flush();
  assert.deepEqual(env.said, ['one']);
  env.finish.shift()();
  await flush();
  assert.deepEqual(env.said, ['one', 'two']);
  assert.deepEqual(finished, ['one']);
  env.finish.shift()();
  await flush();
  env.finish.shift()();
  await flush();
  assert.deepEqual(env.said, ['one', 'two', 'three']);
  assert.deepEqual(finished, ['one', 'two', 'three']);
});

test('a message that fails to play does not block the next', async (t) => {
  const { env, engine } = await listening(t);
  t.mock.method(console, 'error', () => {});
  const say = env.say;
  env.say = (text) => (text === 'bad' ? Promise.reject(new Error('synth')) : say(text));
  engine.speak('bad');
  engine.speak('good');
  await flush();
  assert.deepEqual(env.said, ['good']);
});

test('the microphone is silenced while the phone speaks, and just after', async (t) => {
  const { env, engine, socket } = await listening(t);
  const loudest = () => {
    env.audio();
    return Math.max(...decode(socket.sent.at(-1)));
  };
  assert.equal(loudest(), 1000);
  engine.speak('one');
  engine.speak('two');
  await flush();
  assert.equal(loudest(), 0, 'first message');
  env.finish.shift()();
  await flush();
  assert.equal(loudest(), 0, 'between and during the second');
  env.finish.shift()();
  await flush();
  assert.equal(loudest(), 0, 'echo tail');
  t.mock.timers.tick(400);
  assert.equal(loudest(), 1000);
});

test('a dropped line reconnects with a fresh token and keeps the transcript', async (t) => {
  const { env, socket, seen, engine } = await listening(t);
  socket.commit('Suresh and Lakshmi.');
  socket.receive('partial_transcript', { text: 'Arjun is 18 months' });
  socket.drop();
  assert.equal(seen.statuses.at(-1), 'reconnecting');
  assert.equal(engine.transcript, 'Suresh and Lakshmi. Arjun is 18 months');

  await run(t, env, RETRY_MS[0]);
  assert.equal(env.sockets.length, 2);
  assert.equal(new URL(env.sockets[1].url).searchParams.get('token'), 'token-2');
  env.sockets[1].ready();
  await run(t, env, QUIET_RECONNECT_MS * 2);
  assert.deepEqual(seen.errors, [], 'a drop mended at once is not announced');
  env.sockets[1].commit('No fever. Dastak done.');
  assert.equal(seen.statuses.at(-1), 'listening');
  assert.equal(engine.transcript, 'Suresh and Lakshmi. Arjun is 18 months No fever.');
  assert.deepEqual(seen.commands, ['dastak_done']);

  // Late messages from the dead socket are ignored.
  socket.commit('Dastak cancel');
  assert.deepEqual(seen.commands, ['dastak_done']);
});

test('an outage longer than the quiet window is announced, once', async (t) => {
  const { env, socket, seen } = await listening(t);
  env.failTokens = new Error('offline');
  socket.drop();
  await run(t, env, QUIET_RECONNECT_MS - 100);
  assert.deepEqual(seen.errors, []);
  await run(t, env, 200);
  assert.deepEqual(seen.errors, ['Signal lost, reconnecting']);
});

test('a line that keeps dropping is announced, even if each drop mends quickly', async (t) => {
  const { env, socket, seen } = await listening(t);
  socket.drop();
  await run(t, env, RETRY_MS[0]);
  env.sockets[1].ready();
  await run(t, env, 1000);
  env.sockets[1].drop();
  await run(t, env, QUIET_RECONNECT_MS);
  assert.deepEqual(seen.errors, [SPOKEN.signalLost]);
});

test('one outage is announced once, and retries back off', async (t) => {
  const { env, socket, seen } = await listening(t);
  env.failTokens = new Error('offline');
  socket.drop();
  await run(t, env, 500 + 1000 + 2000 + 4000);
  assert.deepEqual(seen.errors, [SPOKEN.signalLost]);
  env.failTokens = null;
  await run(t, env, 8000);
  assert.equal(env.sockets.length, 2);
  env.sockets[1].ready();
  await run(t, env, 11_000);
  env.sockets.at(-1).drop();
  await run(t, env, QUIET_RECONNECT_MS);
  assert.deepEqual(seen.errors, [SPOKEN.signalLost, SPOKEN.signalLost], 'a new outage speaks again');
});

test('a silent line, a server error and a connect that hangs all count as drops', async (t) => {
  const { env, seen } = await listening(t);
  for (let done = 0; done <= SILENT_SERVER_MS + 500; done += 500) {
    t.mock.timers.tick(500);
    env.audio();
  }
  assert.equal(env.sockets[0].closed, true);
  await run(t, env, RETRY_MS[0]);
  env.sockets[1].receive('session_time_limit_exceeded', { error: 'too long' });
  assert.equal(env.sockets[1].closed, true);
  await run(t, env, RETRY_MS[1]);
  assert.equal(env.sockets.length, 3);
  // Never becomes ready.
  for (let done = 0; done < CONNECT_TIMEOUT_MS; done += 500) {
    t.mock.timers.tick(500);
    env.audio();
  }
  assert.equal(env.sockets[2].closed, true);
  assert.deepEqual(seen.errors, [SPOKEN.signalLost]);
});

test('the phone never commits by hand, even when a command sits uncommitted', async (t) => {
  const { env, socket } = await listening(t);
  socket.receive('partial_transcript', { text: 'He is eighteen months. Dastak done' });
  await run(t, env, 5000);
  assert.equal(socket.sent.filter((message) => message.commit).length, 0);
});

test('commit_throttled closes the session, so it counts as a drop', async (t) => {
  const { env, socket } = await listening(t);
  socket.receive('commit_throttled', { error: 'only 0.20s of uncommitted audio' });
  assert.equal(socket.closed, true);
  await run(t, env, RETRY_MS[0]);
  assert.equal(env.sockets.length, 2);
});

test('the earphone button repeats the last command, once per press', async (t) => {
  const { env, socket, seen } = await listening(t);
  env.press();
  assert.deepEqual(seen.commands, []);
  socket.commit('Dastak done');
  t.mock.timers.tick(1000);
  env.press();
  env.press();
  assert.deepEqual(seen.commands, ['dastak_done', 'dastak_done']);
});

test('a microphone that goes quiet is reported and reopened', async (t) => {
  const { env, seen } = await listening(t);
  env.loseMic();
  t.mock.timers.tick(250);
  await flush();
  assert.deepEqual(seen.errors, [SPOKEN.micFailed]);
  assert.equal(env.mics, 2);
});

test('a blocked microphone is said plainly and nothing is connected', async () => {
  const env = fakeEnv();
  env.micError = Object.assign(new Error('no'), { name: 'NotAllowedError' });
  const engine = new ElevenLabsVoiceEngine(env);
  const errors = [];
  engine.on('error', (e) => errors.push(e));
  assert.equal(await engine.start(), false);
  assert.deepEqual(errors, [SPOKEN.micBlocked]);
  assert.equal(env.sockets.length, 0);
});

test('stop releases everything and nothing reconnects', async (t) => {
  const { env, engine, socket, seen } = await listening(t);
  const spoken = engine.speak('one');
  await flush();
  engine.stop();
  await spoken;
  assert.equal(socket.closed, true);
  assert.equal(env.micClosed, 1);
  assert.equal(env.hushed, 1);
  assert.equal(env.press, null);
  t.mock.timers.tick(60_000);
  await flush();
  assert.equal(env.sockets.length, 1);
  assert.deepEqual(seen.errors, []);
});

// --- Silence and noise: nothing nobody said may reach the transcript. ---

/** Hiss at `level` RMS, as auto gain makes of a quiet room. */
const hiss = (level, seed) => {
  let state = seed;
  return Int16Array.from({ length: 1600 }, () => {
    state = (state * 1103515245 + 12345) % 2 ** 31;
    return Math.round((state / 2 ** 31 - 0.5) * 2 * level * Math.sqrt(3));
  });
};
const tone = () => Int16Array.from({ length: 1600 }, (_, i) => Math.round(4000 * Math.sin(i / 7)));
const loudest = (message) => Math.max(...decode(message).map(Math.abs));

test('with the gate on, a silent or hissing room reaches the server as silence', async (t) => {
  const { env, socket } = await listening(t, {});
  for (let i = 0; i < 100; i++) env.audio(hiss(900, i + 1));
  for (let i = 0; i < 3; i++) env.audio(tone());
  for (let i = 0; i < 100; i++) env.audio(new Int16Array(1600));
  const sent = socket.sent.map(loudest);
  assert.equal(sent.length, 203, 'a block for every block: the line stays alive');
  assert.ok(sent.slice(0, 100).every((level) => level === 0), 'hiss');
  assert.ok(sent.slice(100, 104).every((level) => level > 0), 'a voice gets through');
  assert.ok(sent.slice(110).every((level) => level === 0), 'silence');
});

test('a room that gets louder is learnt within three seconds', async (t) => {
  const { env, socket } = await listening(t, {});
  for (let i = 0; i < 50; i++) env.audio(hiss(30, i + 1));
  const before = socket.sent.length;
  for (let i = 0; i < 100; i++) env.audio(hiss(900, i + 1));
  const sent = socket.sent.slice(before).map(loudest);
  // Plus the hold after the last block that still counted as loud.
  assert.ok(sent.slice(DEFAULT_GATE.window + DEFAULT_GATE.hold + 2).every((level) => level === 0));
});

test('a phantom word the recogniser repeats in the quiet is not kept when the line drops', async (t) => {
  const { env, socket, engine, seen } = await listening(t);
  // The server repeats its last partial with every keepalive.
  for (let i = 0; i < 20; i++) {
    socket.receive('partial_transcript', { text: 'Fever.' });
    await run(t, env, 1600);
  }
  socket.drop();
  assert.equal(engine.transcript, '');
  assert.deepEqual(seen.transcripts, []);
});

test('with the confidence guard, a short committed phantom is dropped unless confidently heard', async (t) => {
  const { env, socket, engine } = await listening(t, { gate: false, confidence: true });
  assert.equal(new URL(socket.url).searchParams.get('include_timestamps'), 'true');
  socket.commit('Fever.', -2.5);
  socket.commit('SPAQ', -1.4);
  socket.commitPlain('Dose.');
  await run(t, env, SCORES_WAIT_MS);
  assert.equal(engine.transcript, '', 'phantoms');
  socket.commit('No fever.', -0.4);
  socket.commit('He has had a fever since yesterday.', -1.8);
  assert.equal(engine.transcript, 'No fever. He has had a fever since yesterday.');
});

test('with the confidence guard, a command in a weak segment counts; its stray word does not', async (t) => {
  const { socket, engine, seen } = await listening(t, { gate: false, confidence: true });
  socket.commit('Fever. Dastak skip.', -1.5);
  assert.deepEqual(seen.commands, ['dastak_skip']);
  assert.equal(engine.transcript, '');
});

test('with the confidence guard, scores may come first, and a commit without them is kept after a wait', async (t) => {
  const { env, socket, engine } = await listening(t, { gate: false, confidence: true });
  socket.receive('committed_transcript_with_timestamps', { text: 'No.', words: [{ text: 'No.', type: 'word', logprob: -0.2 }] });
  socket.commitPlain('No.');
  assert.equal(engine.transcript, 'No.');
  socket.commitPlain('The mother is at the market.');
  assert.equal(engine.transcript, 'No.', 'waits for the scores');
  await run(t, env, SCORES_WAIT_MS);
  assert.equal(engine.transcript, 'No. The mother is at the market.');
});

// --- Which guards are on. ---

test('by default the gate and the left-over guard are on, the confidence guard off', () => {
  assert.deepEqual(DEFAULT_GUARDS, { gate: true, confidence: false, dropShort: true });
  const engine = new ElevenLabsVoiceEngine(fakeEnv());
  assert.deepEqual(engine.guards, DEFAULT_GUARDS);
  assert.equal(describeGuards(engine.guards), 'gate on, confidence off, dropShort on');
  const changed = new ElevenLabsVoiceEngine(fakeEnv(), { gate: false, confidence: true, dropShort: undefined });
  assert.equal(describeGuards(changed.guards), 'gate off, confidence on, dropShort on');
});

test('the guards in use are logged when a run starts', async (t) => {
  const logged = [];
  t.mock.method(console, 'info', (...args) => logged.push(args.join(' ')));
  const engine = new ElevenLabsVoiceEngine(fakeEnv(), { gate: false });
  t.after(() => engine.stop());
  void engine.start();
  await flush();
  assert.deepEqual(logged, ['voice guards: gate off, confidence off, dropShort on']);
});

test('without the confidence guard, a quietly said "Yes" or "Fever" is kept at once, unscored', async (t) => {
  const { socket, engine, seen } = await listening(t);
  assert.equal(new URL(socket.url).searchParams.get('include_timestamps'), null, 'no scores asked for');
  socket.commitPlain('Yes.');
  socket.commit('Fever.', -2.5);
  socket.commitPlain('Dastak done.');
  assert.equal(engine.transcript, 'Yes. Fever.');
  assert.deepEqual(seen.commands, ['dastak_done']);
});

test('with the left-over guard off, a short partial is kept when the line drops', async (t) => {
  const { socket, engine } = await listening(t, { gate: false, dropShort: false });
  socket.receive('partial_transcript', { text: 'Fever.' });
  socket.drop();
  assert.equal(engine.transcript, 'Fever.');
});

test('each message is reported once tried, and one the phone could not say gets a tone', async (t) => {
  const { env, engine } = await listening(t);
  const tones = [];
  env.tone = (kind) => tones.push(kind);
  const said = [];
  engine.on('said', (line) => said.push(line));
  engine.speak('Checking');
  engine.speak('All good');
  await flush();
  env.finish.shift()('spoken');
  await flush();
  env.finish.shift()('failed');
  await flush();
  assert.deepEqual(said, [
    { text: 'Checking', heard: true },
    { text: 'All good', heard: false },
  ]);
  assert.deepEqual(tones, ['unheard']);
});

test('a message cut off by stop() is not reported and gets no tone', async (t) => {
  const { env, engine } = await listening(t);
  const tones = [];
  env.tone = (kind) => tones.push(kind);
  const said = [];
  engine.on('said', (line) => said.push(line));
  const spoken = engine.speak('Checking');
  await flush();
  engine.stop();
  await spoken;
  assert.deepEqual(said, []);
  assert.deepEqual(tones, []);
});

// ---------------------------------------------------------------------------
// Sounds never overlap speech (#445, guarding #232)
// ---------------------------------------------------------------------------

/**
 * Fails if any sound starts while a line is being said, or within the gap of
 * a line's start or end on either side of the sound.
 */
function assertNoOverlap(events) {
  const lines = [];
  for (const [at, what] of events) {
    if (what.startsWith('start:')) lines.push({ from: at, to: Infinity, text: what.slice(6) });
    if (what.startsWith('end:')) lines.findLast((line) => line.text === what.slice(4)).to = at;
  }
  for (const [at, what] of events) {
    if (!what.startsWith('sound:')) continue;
    const ends = at + soundMs(what.slice(6));
    for (const line of lines) {
      const clear = ends + SOUND_GAP_MS <= line.from || line.to + SOUND_GAP_MS <= at;
      assert.ok(clear, `${what} at ${at} overlaps "${line.text}" (${line.from}-${line.to})`);
    }
  }
}

/** Moves the fake clock in small steps, letting the queue run between them. */
async function wait(t, ms) {
  for (let done = 0; done < ms; done += 10) {
    t.mock.timers.tick(10);
    await flush();
  }
}

const sounds = (env) => env.events.filter(([, what]) => what.startsWith('sound:'));

test('the processing tick starts after 1 s and repeats every 1.5 s', async (t) => {
  const { env, engine } = await listening(t);
  const t0 = Date.now();
  engine.startTicking();
  await wait(t, TICK_FIRST_MS + 2 * TICK_EVERY_MS);
  assert.deepEqual(
    sounds(env).map(([at]) => at - t0),
    [TICK_FIRST_MS, TICK_FIRST_MS + TICK_EVERY_MS, TICK_FIRST_MS + 2 * TICK_EVERY_MS],
  );
  engine.stopTicking();
  await wait(t, 5000);
  assert.equal(sounds(env).length, 3);
});

test('a line stops the tick at once, and waits out the gap after the last tick', async (t) => {
  const { env, engine } = await listening(t);
  engine.startTicking();
  await wait(t, TICK_FIRST_MS);
  const tickAt = sounds(env)[0][0];
  engine.speak('Saved. Say Dastak at the next door.');
  await wait(t, 10);
  assert.deepEqual(env.said, [], 'not said on top of the tick');
  await wait(t, soundMs('processing') + SOUND_GAP_MS);
  assert.equal(env.said.length, 1);
  assert.ok(env.events.at(-1)[0] >= tickAt + soundMs('processing') + SOUND_GAP_MS);
  await wait(t, 10_000);
  env.finish.shift()();
  await wait(t, 5000);
  assert.equal(sounds(env).length, 1, 'no tick after the line');
  assertNoOverlap(env.events);
});

test('a tick never falls on a line already being said, nor just after it', async (t) => {
  const { env, engine } = await listening(t);
  engine.speak('A long line that takes a while to say.');
  await flush();
  engine.startTicking();
  await wait(t, 4000);
  assert.equal(sounds(env).length, 0, 'silent while the line plays');
  env.finish.shift()();
  await wait(t, 3000);
  assert.ok(sounds(env).length >= 1, 'ticks once the line is over');
  assertNoOverlap(env.events);
});

test('a failed or saved sound plays between lines with a gap on each side, never over them', async (t) => {
  const { env, engine } = await listening(t);
  engine.speak('one');
  engine.cue('failed');
  engine.speak("Couldn't save. Say Dastak confirm to try again.");
  engine.cue('saved');
  engine.speak('Saved. Say Dastak at the next door.');
  for (let i = 0; i < 3; i++) {
    await wait(t, 2000);
    env.finish.shift()?.();
  }
  await wait(t, 2000);
  assert.deepEqual(
    env.events.map(([, what]) => what),
    [
      'start:one',
      'end:one',
      'sound:failed',
      "start:Couldn't save. Say Dastak confirm to try again.",
      "end:Couldn't save. Say Dastak confirm to try again.",
      'sound:saved',
      'start:Saved. Say Dastak at the next door.',
      'end:Saved. Say Dastak at the next door.',
    ],
  );
  assertNoOverlap(env.events);
});

test('the microphone stays muted while a sound plays, so it is not heard as words', async (t) => {
  const { env, engine, socket } = await listening(t);
  const loudest = () => {
    env.audio();
    return Math.max(...decode(socket.sent.at(-1)));
  };
  engine.cue('saved');
  await flush();
  assert.equal(loudest(), 0);
  await wait(t, soundMs('saved') + 400);
  assert.equal(loudest(), 1000);
});

test('hush and stop end the tick; a hushed sound is not played', async (t) => {
  const { env, engine } = await listening(t);
  engine.startTicking();
  engine.hush();
  await wait(t, 5000);
  assert.equal(sounds(env).length, 0);
  engine.speak('one');
  engine.cue('failed');
  engine.hush();
  await wait(t, 2000);
  assert.equal(sounds(env).length, 0, 'dropped with the queue');
  engine.startTicking();
  engine.stop();
  await wait(t, 5000);
  assert.equal(sounds(env).length, 0);
});

test('a line cut by hush during the gap after a sound is never said', async (t) => {
  const { env, engine } = await listening(t);
  engine.cue('failed');
  engine.speak('dropped');
  await wait(t, soundMs('failed') + 10);
  engine.hush();
  await wait(t, 2000);
  assert.deepEqual(env.said, []);
});

test('the watchdog still marks a line it could not say: the unheard tone follows a failed line', async (t) => {
  const { env, engine } = await listening(t);
  const tones = [];
  env.tone = (kind) => tones.push(kind);
  engine.cue('failed');
  engine.speak('Signal lost, reconnecting');
  await wait(t, 1000);
  env.finish.shift()('failed');
  await wait(t, 100);
  assert.deepEqual(tones, ['unheard']);
  assertNoOverlap(env.events);
});
