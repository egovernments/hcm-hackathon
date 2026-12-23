import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  CONNECT_TIMEOUT_MS,
  ElevenLabsVoiceEngine,
  QUIET_RECONNECT_MS,
  RETRY_MS,
  SETTLE_MS,
  SILENT_SERVER_MS,
  SPOKEN,
} from '../elevenlabs.js';

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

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
        commit: (text) => socket.receive('committed_transcript', { text }),
        drop: () => handlers.closed(),
      };
      env.sockets.push(socket);
      return socket;
    },
    async openMic(onAudio, onLost) {
      if (env.micError) throw env.micError;
      env.mics++;
      env.audio = () => onAudio(new Int16Array(1600).fill(1000));
      env.loseMic = onLost;
      return { description: 'fake mic', close: () => env.micClosed++ };
    },
    say(text) {
      env.said.push(text);
      return new Promise((resolve) => env.finish.push(resolve));
    },
    hush() {
      env.hushed++;
      env.finish.splice(0).forEach((resolve) => resolve());
    },
    tone: () => {},
    onMediaKey(press) {
      env.press = press;
      return () => (env.press = null);
    },
    unlock: () => {},
  };
  return env;
}

async function listening(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_000_000 });
  t.mock.method(console, 'warn', () => {});
  const env = fakeEnv();
  const engine = new ElevenLabsVoiceEngine(env);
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
