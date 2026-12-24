import assert from 'node:assert/strict';
import { test } from 'node:test';

import { StubCamera, STUB_GPS } from '../camera/stub.js';
import { TEST_IMAGE } from '../camera/test-image.js';
import { StubVoiceEngine } from '../voice/stub.js';
import { SOUNDS_OFF, effectiveSounds } from '../voice/sounds.js';
import { HELD_FIX, SAY, TIMINGS, VisitFlow, duplicateAnswerIn, followingCommand } from './flow.js';

const NOW = '2026-12-23T10:00:00.000Z';
const MATCH =
  'This household was already visited near here. Say Dastak revisit or Dastak new house.';
const HCM_DOWN = "Couldn't save to HCM. Trying again.";
const TALK = 'Suresh, my wife Lakshmi, and our son Arjun. He is 18 months.';

const CLEAR = [200, { status: 'clear', spoken: 'Clear, go ahead.' }];
const POSSIBLE = [200, { status: 'possible_match', spoken: MATCH }];
const SAVED = [200, { dastakRecordSaved: true }];
const DOWN = [502, { error: HCM_DOWN, spoken: HCM_DOWN }];

const result = ({ gaps = [], summary = 'All good. Say Dastak confirm.', people = 3 } = {}) => ({
  household: { headName: people ? 'Suresh' : '', memberCount: people },
  individuals: Array.from({ length: people }, (_, i) => ({ name: `Person ${i}`, isHead: !i })),
  delivery: [],
  gaps: gaps.map((spoken) => ({ type: 'sop', blocking: true, priority: 1, spoken })),
  allClear: !gaps.length,
  summarySpoken: summary,
});

class Voice extends StubVoiceEngine {
  constructor(speakMs = 0) {
    super({ script: [], everyMs: 60_000, speakMs });
  }
  command(command) {
    this.emit('command', command);
  }
  hear(text) {
    this.emit('heard', text);
    this.keep(text);
  }
}

class Camera extends StubCamera {
  fix = STUB_GPS;
  /** The position held between doors: `{ gps, ageMs }`, or null. */
  held = null;
  heldReads = 0;
  heldGps(maxAgeMs, maxAccuracyM) {
    this.heldReads++;
    const held = this.held;
    if (!held || held.ageMs >= maxAgeMs || held.gps.accuracyM > maxAccuracyM) return null;
    return { ...held.gps };
  }
  starts = 0;
  stops = 0;
  async start() {
    this.starts++;
    return super.start();
  }
  async stop() {
    this.stops++;
    return super.stop();
  }
  async getGps() {
    return this.fix && { ...this.fix };
  }
  fail(spoken) {
    this.emit('camera_failed', spoken);
  }
}

const pause = () => new Promise((resolve) => setTimeout(resolve, 60));
const say = (text) => ({ say: text });

/** `replies` maps a path to the answers it gives, in order. */
async function shift(t, replies = {}, timings = {}, now = () => new Date(NOW), speakMs = 0, sounds) {
  const voice = new Voice(speakMs);
  const camera = new Camera();
  const calls = [];
  const fetch = async (url, init) => {
    calls.push([url, JSON.parse(init.body)]);
    const reply = replies[url]?.shift();
    if (reply === 'hang') return new Promise(() => {});
    if (!reply || reply === 'offline') throw new TypeError('fetch failed');
    const [status, body] = reply;
    return { status, json: async () => structuredClone(body) };
  };
  let ids = 0;
  const flow = new VisitFlow({
    voice,
    camera,
    fetch,
    now,
    newId: () => `visit-${++ids}`,
    timings: { gpsMs: 40, doorFixMs: 40, duplicateMs: 20, analyseMs: 200, saveMs: 200, retryMs: [0, 0, 0], skipQuietMs: 10, skipMaxMs: 150, commandFollowMs: 20, ...timings },
    ...(sounds ? { sounds: () => sounds } : {}),
  });
  t.after(() => voice.stop());

  /** A step is a command, `say(words)`, or an array of both heard as one segment. */
  const run = async (...steps) => {
    for (const step of steps) {
      for (const part of [step].flat()) {
        if (typeof part === 'string') voice.command(part);
        else voice.hear(part.say);
      }
      await pause();
    }
  };
  assert.equal(await flow.startShift(), true);
  return { flow, voice, camera, calls, run };
}

const DUPLICATE = ['/api/duplicate/check', { ...STUB_GPS, doorwayFrame: TEST_IMAGE }];

/** Collects what the flow sends to the ?log= test log. */
const logged = (s) => {
  const filed = [];
  s.flow.deps.log = { start() {}, dropped() {}, filed: (log) => filed.push(log) };
  return filed;
};

const capture = ({ id = 'visit-1', transcript = TALK, round = 1 } = {}) => ({
  visitId: id,
  workerId: '',
  startedAt: NOW,
  endedAt: NOW,
  gps: { ...STUB_GPS },
  doorwayFrame: TEST_IMAGE,
  frames: Array(Math.min(round * 10, 15)).fill(TEST_IMAGE),
  transcript,
  round,
});
const analyse = (options, previous) => [
  '/api/visit/analyse',
  previous ? { ...capture(options), previous } : capture(options),
];
const confirm = (options, analysed) => [
  '/api/visit/confirm',
  { capture: { ...capture(options), doorwayFrame: '', frames: [], round: 1 }, result: analysed },
];
const skip = (fields) => [
  '/api/visit/skip',
  {
    visitId: 'visit-1',
    workerId: '',
    lat: STUB_GPS.lat,
    lng: STUB_GPS.lng,
    doorwayFrame: TEST_IMAGE,
    hcmOutcome: 'closed',
    ...fields,
  },
];

test('no nearby household: one visit, done, confirm', async (t) => {
  const good = result();
  const s = await shift(t, {
    '/api/duplicate/check': [CLEAR],
    '/api/visit/analyse': [[200, good]],
    '/api/visit/confirm': [SAVED],
  });
  await s.run('dastak', say(TALK), 'dastak_done', 'dastak_confirm');

  assert.deepEqual(s.calls, [DUPLICATE, analyse(), confirm({}, good)]);
  assert.deepEqual(s.voice.spoken, [SAY.ready, SAY.checking, good.summarySpoken, SAY.saved]);
  assert.deepEqual(s.voice.tones, ['start', 'briefing_done', 'briefing_done', 'saved']);
  assert.equal(s.flow.screen.state, 'idle');
  assert.equal(s.flow.screen.lastSave, 'Visit saved');
  assert.equal(s.voice.transcript, '');
});

test('possible match, then revisit: a visit on that household through done and confirm', async (t) => {
  const good = result();
  const s = await shift(t, {
    '/api/duplicate/check': [
      [200, { status: 'possible_match', spoken: MATCH, match: { householdId: 'hh-7' } }],
    ],
    '/api/visit/analyse': [[200, good]],
    '/api/visit/confirm': [SAVED],
  });

  await s.run('dastak', 'dastak_revisit');
  assert.equal(s.flow.screen.state, 'visit');
  assert.equal(s.voice.spoken.at(-1), SAY.checkDosed);

  await s.run(say(TALK), 'dastak_done', 'dastak_confirm');
  const linked = { householdId: 'hh-7' };
  const [, body] = confirm({}, good);
  assert.deepEqual(s.calls, [
    DUPLICATE,
    ['/api/visit/analyse', { ...capture(), ...linked }],
    ['/api/visit/confirm', { ...body, capture: { ...body.capture, ...linked } }],
  ]);
  assert.equal(s.flow.screen.state, 'idle');
});

test('revisit, then skip: no second household is filed', async (t) => {
  const s = await shift(t, {
    '/api/duplicate/check': [
      [200, { status: 'possible_match', spoken: MATCH, match: { householdId: 'hh-7' } }],
    ],
  });
  await s.run('dastak', 'dastak_revisit', 'dastak_skip');
  assert.equal(s.voice.spoken.at(-1), SAY.skipOnRevisit);
  assert.equal(s.flow.screen.state, 'visit');
  assert.equal(s.calls.length, 1);
});

test('"revisit or new house" is asked once: a bare "Dastak" says nothing, and done with no answer goes on without asking again (#461)', async (t) => {
  const good = result();
  const s = await shift(t, { '/api/duplicate/check': [POSSIBLE], '/api/visit/analyse': [[200, good]] });
  const filed = logged(s);
  await s.run('dastak', 'dastak');
  assert.deepEqual(s.voice.spoken, [SAY.ready, MATCH]);
  assert.equal(s.flow.screen.state, 'duplicate');
  // Her answer was not recognised; she carried on talking.
  await s.run(say(TALK), 'dastak_done');
  assert.deepEqual(s.voice.spoken, [SAY.ready, MATCH, SAY.checking, good.summarySpoken]);
  assert.deepEqual(s.calls, [DUPLICATE, analyse()]);
  assert.equal(s.calls[1][1].householdId, undefined, 'goes on as a new house');
  assert.equal(s.flow.screen.state, 'visit');
  await s.run('dastak_revisit', 'dastak_new_house', 'dastak_done');
  assert.equal(s.voice.spoken.filter((line) => line === MATCH).length, 1, 'never asked again');
  assert.ok(!s.voice.spoken.includes(SAY.answerDuplicateFirst));
  assert.equal(filed.length, 0);
});

test('confirm with the question unanswered checks the visit, never asks again and never saves unchecked (#461)', async (t) => {
  const good = result();
  const s = await shift(t, {
    '/api/duplicate/check': [POSSIBLE],
    '/api/visit/analyse': [[200, good]],
    '/api/visit/confirm': [SAVED],
  });
  const filed = logged(s);
  await s.run('dastak', say(TALK), 'dastak_confirm');
  assert.deepEqual(s.calls, [DUPLICATE, analyse()]);
  await s.run('dastak_confirm');
  assert.deepEqual(s.calls.map(([url]) => url), ['/api/duplicate/check', '/api/visit/analyse', '/api/visit/confirm']);
  assert.equal(s.voice.spoken.filter((line) => line === MATCH).length, 1);
  assert.equal(filed[0].duplicateQuestion.asked, true);
  assert.equal(filed[0].duplicateQuestion.answered, false);
  assert.equal(filed[0].duplicateQuestion.answer, 'none');
});

test('answered early, the question never comes back, even when a second check matches (#314)', async (t) => {
  const good = result();
  const s = await shift(t, {
    '/api/duplicate/check': [POSSIBLE, POSSIBLE],
    '/api/visit/analyse': [[200, result({ gaps: ['Must fix: say the age.'] })], [200, good]],
  });
  await s.run('dastak', 'dastak_new_house', say(TALK), 'dastak_done', say('He is 18 months.'), 'dastak_done');
  assert.equal(s.voice.spoken.filter((line) => line === MATCH).length, 1);
  assert.equal(s.flow.screen.state, 'visit');
  assert.equal(s.flow.screen.allClear, true);
});

test('possible match, then new house: a normal visit', async (t) => {
  const good = result();
  const s = await shift(t, {
    '/api/duplicate/check': [POSSIBLE],
    '/api/visit/analyse': [[200, good]],
    '/api/visit/confirm': [SAVED],
  });
  await s.run('dastak', 'dastak_new_house', say(TALK), 'dastak_done', 'dastak_confirm');

  assert.deepEqual(s.calls, [DUPLICATE, analyse(), confirm({}, good)]);
  assert.deepEqual(s.voice.spoken, [SAY.ready, MATCH, SAY.checking, good.summarySpoken, SAY.saved]);
  assert.deepEqual(s.voice.tones, ['start', 'briefing_done', 'briefing_done', 'saved']);
});

test('the visit runs from "Dastak" to "Dastak confirm", through a revisit answer and a second round', async (t) => {
  const good = result();
  let clock = Date.parse(NOW);
  const at = (seconds) => (clock = Date.parse(NOW) + seconds * 1000);
  const s = await shift(
    t,
    {
      '/api/duplicate/check': [
        [200, { status: 'possible_match', spoken: MATCH, match: { householdId: 'hh-7' } }],
      ],
      '/api/visit/analyse': [[200, result({ gaps: ['Ask the age.'] })], [200, good]],
      '/api/visit/confirm': [SAVED],
    },
    {},
    () => new Date(clock),
  );
  const iso = (seconds) => new Date(Date.parse(NOW) + seconds * 1000).toISOString();

  await s.run('dastak');
  at(20);
  await s.run('dastak_revisit', say(TALK));
  at(60);
  await s.run('dastak_done');
  at(100);
  await s.run('dastak_done');
  at(150);
  await s.run('dastak_confirm');

  const sent = s.calls.filter(([url]) => url !== '/api/duplicate/check').map(([url, body]) => [url, body.capture ?? body]);
  assert.deepEqual(
    sent.map(([url, c]) => [url, c.startedAt, c.endedAt]),
    [
      ['/api/visit/analyse', iso(0), iso(60)],
      ['/api/visit/analyse', iso(0), iso(100)],
      ['/api/visit/confirm', iso(0), iso(150)],
    ],
  );
});

test('a resent confirm keeps the time of the "Dastak confirm" that sent it', async (t) => {
  const good = result();
  let clock = Date.parse(NOW);
  const s = await shift(
    t,
    { '/api/duplicate/check': [CLEAR], '/api/visit/analyse': [[200, good]], '/api/visit/confirm': [DOWN, SAVED] },
    {},
    () => new Date((clock += 1000)),
  );
  await s.run('dastak', say(TALK), 'dastak_done', 'dastak_confirm');
  const confirms = s.calls.filter(([url]) => url === '/api/visit/confirm');
  assert.equal(confirms.length, 2);
  assert.equal(confirms[0][1].capture.endedAt, confirms[1][1].capture.endedAt);
});

test('three correction rounds, then all clear and confirm', async (t) => {
  const one = result({ gaps: ['How old is Arjun?', 'You have not given the health talk.'] });
  const two = result({ gaps: ['What is your wife called?'] });
  const three = result({ gaps: ['Ask about fever.'] });
  const good = result();
  const s = await shift(t, {
    '/api/duplicate/check': [CLEAR],
    '/api/visit/analyse': [[200, one], [200, two], [200, three], [200, good]],
    '/api/visit/confirm': [SAVED],
  });
  await s.run('dastak', say('One.'), 'dastak_done', 'dastak_confirm', say('Two.'), 'dastak_done');
  await s.run(say('Three.'), 'dastak_done', say('Four.'), 'dastak_done');
  assert.equal(s.flow.screen.round, 4);
  assert.equal(s.flow.screen.allClear, true);
  await s.run('dastak_confirm');

  const last = { transcript: 'One. Two. Three. Four.', round: 4 };
  assert.deepEqual(s.calls, [
    DUPLICATE,
    analyse({ transcript: 'One.' }),
    analyse({ transcript: 'One. Two.', round: 2 }, one),
    analyse({ transcript: 'One. Two. Three.', round: 3 }, two),
    analyse(last, three),
    confirm(last, good),
  ]);
  assert.deepEqual(s.voice.spoken, [
    SAY.ready,
    SAY.checking,
    ...['How old is Arjun?', 'You have not given the health talk.'],
    SAY.notReady,
    SAY.checking,
    'What is your wife called?',
    SAY.checking,
    'Ask about fever.',
    SAY.checking,
    good.summarySpoken,
    SAY.saved,
  ]);
  // One camera run to prime, one per round.
  assert.equal(s.camera.starts, 1 + 5);
});

test('all clear with an advisory gap reads the gap, then the summary', async (t) => {
  const advised = { ...result(), gaps: [{ blocking: false, spoken: 'Mention the next visit.' }] };
  const s = await shift(t, { '/api/duplicate/check': [CLEAR], '/api/visit/analyse': [[200, advised]] });
  await s.run('dastak', say(TALK), 'dastak_done');

  assert.deepEqual(s.voice.spoken, [SAY.ready, SAY.checking, 'Mention the next visit.', advised.summarySpoken]);
});

test('confirm: a 502 twice, then success, resends the same request', async (t) => {
  const good = result();
  const s = await shift(t, {
    '/api/duplicate/check': [CLEAR],
    '/api/visit/analyse': [[200, good]],
    '/api/visit/confirm': [DOWN, DOWN, SAVED],
  });
  await s.run('dastak', say(TALK), 'dastak_done', 'dastak_confirm');

  const sent = confirm({}, good);
  assert.deepEqual(s.calls, [DUPLICATE, analyse(), sent, sent, sent]);
  assert.deepEqual(s.voice.spoken, [SAY.ready, SAY.checking, good.summarySpoken, HCM_DOWN, SAY.saved]);
  assert.equal(s.voice.tones.at(-1), 'saved');
  assert.equal(s.flow.screen.state, 'idle');
});

test('confirm failing four times keeps the visit for another try', async (t) => {
  const good = result();
  const s = await shift(t, {
    '/api/duplicate/check': [CLEAR],
    '/api/visit/analyse': [[200, good]],
    '/api/visit/confirm': [DOWN, 'offline', DOWN, DOWN, SAVED],
  });
  await s.run('dastak', say(TALK), 'dastak_done', 'dastak_confirm');

  const sent = confirm({}, good);
  assert.deepEqual(s.calls, [DUPLICATE, analyse(), sent, sent, sent, sent]);
  assert.deepEqual(s.voice.spoken, [
    SAY.ready,
    SAY.checking,
    good.summarySpoken,
    HCM_DOWN,
    SAY.confirmFailed,
  ]);
  assert.equal(s.flow.screen.state, 'visit');
  assert.equal(s.flow.screen.lastSave, 'Visit not saved');
  assert.ok(!s.voice.tones.includes('saved'));

  await s.run('dastak_confirm');
  assert.deepEqual(s.calls.slice(6), [sent]);
  assert.equal(s.voice.tones.at(-1), 'saved');
});

test('cancel after a failed save does not claim nothing was recorded', async (t) => {
  const s = await shift(t, {
    '/api/duplicate/check': [CLEAR],
    '/api/visit/analyse': [[200, result()]],
    '/api/visit/confirm': [DOWN, DOWN, DOWN, DOWN],
  });
  await s.run('dastak', say(TALK), 'dastak_done', 'dastak_confirm', 'dastak_cancel');

  assert.equal(s.calls.length, 6);
  assert.equal(s.voice.spoken.at(-1), SAY.cancelledAfterFailedSave);
});

test('confirm refused with a blocking gap speaks it and needs another done', async (t) => {
  const good = result();
  const s = await shift(t, {
    '/api/duplicate/check': [CLEAR],
    '/api/visit/analyse': [[200, good]],
    '/api/visit/confirm': [[422, { spoken: 'How old is the child, in months?' }]],
  });
  await s.run('dastak', say(TALK), 'dastak_done', 'dastak_confirm', 'dastak_confirm');

  assert.deepEqual(s.calls, [DUPLICATE, analyse(), confirm({}, good)]);
  assert.deepEqual(s.voice.spoken.slice(3), ['How old is the child, in months?', SAY.notReady]);

  // The server wrote nothing, so cancel can say so.
  await s.run('dastak_cancel');
  assert.equal(s.voice.spoken.at(-1), SAY.cancelled);
});

test('commands during a save wait for it', async (t) => {
  const s = await shift(t, {
    '/api/duplicate/check': [CLEAR],
    '/api/visit/analyse': [[200, result()]],
    '/api/visit/confirm': ['hang', SAVED],
  });
  await s.run('dastak', say(TALK), 'dastak_done', 'dastak_confirm', 'dastak_cancel');
  assert.equal(s.voice.spoken.at(-1), SAY.stillSaving);
  assert.equal(s.flow.screen.state, 'saving');

  // The first attempt times out and the resend succeeds.
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(s.calls.filter(([url]) => url === '/api/visit/confirm').length, 2);
  assert.equal(s.flow.screen.state, 'idle');
});

test('skip with the head of household named: no questions', async (t) => {
  const s = await shift(t, { '/api/duplicate/check': [CLEAR], '/api/visit/skip': [SAVED] });
  const words = 'Nobody home. The head is Fernandes.';
  await s.run('dastak', ['dastak_skip', say(words)]);

  assert.deepEqual(s.calls, [
    DUPLICATE,
    skip({ reason: 'closed', spokenReason: words, headName: 'Fernandes' }),
  ]);
  assert.deepEqual(s.voice.spoken, [SAY.ready, SAY.saved]);
  assert.deepEqual(s.voice.tones, ['start', 'saved']);
  assert.equal(s.flow.screen.state, 'idle');
  assert.equal(s.flow.screen.lastSave, 'Skip saved');
});

test('skip without the head of household asks, and takes the next thing said', async (t) => {
  const s = await shift(t, { '/api/duplicate/check': [CLEAR], '/api/visit/skip': [SAVED] });
  await s.run('dastak', say("We don't want it."), 'dastak_skip', say("It's Kumar."));

  assert.deepEqual(s.calls, [
    DUPLICATE,
    skip({ reason: 'refused', spokenReason: "We don't want it.", headName: 'Kumar' }),
  ]);
  assert.deepEqual(s.voice.spoken, [SAY.ready, SAY.askHead, SAY.saved]);
  assert.deepEqual(s.voice.tones, ['start', 'saved']);
});

test('skip with no reason spoken asks for it, then the name', async (t) => {
  const s = await shift(t, { '/api/duplicate/check': [CLEAR], '/api/visit/skip': [SAVED] });
  await s.run('dastak', 'dastak_skip', say('The door is locked.'), say("I don't know."));

  assert.deepEqual(s.calls, [
    DUPLICATE,
    skip({ reason: 'closed', spokenReason: 'The door is locked.', headName: '' }),
  ]);
  assert.deepEqual(s.voice.spoken, [SAY.ready, SAY.askReason, SAY.askHead, SAY.saved]);
});

test('a skip that cannot be saved is resent unchanged on the next skip', async (t) => {
  const s = await shift(t, {
    '/api/duplicate/check': [CLEAR],
    '/api/visit/skip': [DOWN, DOWN, DOWN, DOWN, SAVED],
  });
  const words = 'Nobody home. The head is Fernandes.';
  await s.run('dastak', ['dastak_skip', say(words)]);
  assert.deepEqual(s.voice.spoken, [SAY.ready, HCM_DOWN, SAY.skipFailed]);
  assert.equal(s.flow.screen.state, 'visit');

  await s.run('dastak_skip');
  const sent = skip({ reason: 'closed', spokenReason: words, headName: 'Fernandes' });
  assert.deepEqual(s.calls, [DUPLICATE, sent, sent, sent, sent, sent]);
  assert.equal(s.flow.screen.state, 'idle');
});

test('skip goes ahead even if talk nearby never stops', async (t) => {
  const s = await shift(t, { '/api/duplicate/check': [CLEAR], '/api/visit/skip': [SAVED] }, { skipQuietMs: 100 });
  await s.run('dastak', ['dastak_skip', say('Nobody home. The head is Rao.')]);
  const chatter = setInterval(() => s.voice.emit('partial', `and ${Date.now()}`), 20);
  await new Promise((resolve) => setTimeout(resolve, 250));
  clearInterval(chatter);

  assert.equal(s.calls.length, 2);
  assert.equal(s.flow.screen.state, 'idle');
});

test('a skip that fails after "done" turns the camera back on', async (t) => {
  const s = await shift(t, {
    '/api/duplicate/check': [CLEAR],
    '/api/visit/analyse': ['hang'],
    '/api/visit/skip': [DOWN, DOWN, DOWN, DOWN],
  });
  await s.run('dastak', say('Nobody home. The head is Rao.'), 'dastak_done');
  const starts = s.camera.starts;
  await s.run('dastak_skip');

  assert.equal(s.flow.screen.state, 'visit');
  assert.equal(s.camera.starts, starts + 1);
});

test('cancel mid-visit discards everything; the next door starts clean', async (t) => {
  const good = result();
  const s = await shift(t, {
    '/api/duplicate/check': [CLEAR, CLEAR],
    '/api/visit/analyse': [[200, good]],
  });
  await s.run('dastak', say('Is this the Rao house? No, next door.'), 'dastak_cancel');
  assert.deepEqual(s.calls, [DUPLICATE]);
  assert.equal(s.voice.transcript, '');
  assert.equal(s.camera.stops, 2);

  await s.run('dastak', say(TALK), 'dastak_done');
  assert.deepEqual(s.calls, [DUPLICATE, DUPLICATE, analyse({ id: 'visit-2' })]);
  assert.deepEqual(s.voice.spoken, [SAY.ready, SAY.cancelled, SAY.checking, good.summarySpoken]);
});

test('cancel while the visit is being checked ignores the late answer', async (t) => {
  const s = await shift(t, { '/api/duplicate/check': [CLEAR], '/api/visit/analyse': ['hang'] });
  await s.run('dastak', say(TALK), 'dastak_done', 'dastak_cancel');
  await new Promise((resolve) => setTimeout(resolve, 250));

  assert.deepEqual(s.calls, [DUPLICATE, analyse()]);
  assert.deepEqual(s.voice.spoken, [SAY.ready, SAY.checking, SAY.cancelled]);
  assert.equal(s.flow.screen.state, 'idle');
});

test('"Dastak cancel" silences the lines still to come: only the cancel line is said', async (t) => {
  const lines = ['Three things to fix.', 'Must fix: say the age.', 'Must fix: say the third name.'];
  const s = await shift(
    t,
    { '/api/duplicate/check': [CLEAR], '/api/visit/analyse': [[200, result({ gaps: lines })]] },
    {},
    undefined,
    30,
  );
  await s.run('dastak', say(TALK));
  s.voice.command('dastak_done');
  // Cancel while "Checking" or the first line is still being said.
  await new Promise((resolve) => setTimeout(resolve, 45));
  const before = s.voice.spoken.length;
  s.voice.command('dastak_cancel');
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(s.voice.hushes, 1);
  // The line cut off is never finished, and nothing queued after it is said.
  assert.deepEqual(s.voice.spoken.slice(before), [SAY.cancelled]);
  for (const line of lines.slice(1)) assert.ok(!s.voice.spoken.includes(line), line);
  assert.equal(s.flow.screen.state, 'idle');
});

test('"Dastak" during an open visit starts nothing', async (t) => {
  const good = result();
  const s = await shift(t, {
    '/api/duplicate/check': [CLEAR],
    '/api/visit/analyse': [[200, good]],
  });
  await s.run('dastak', say(TALK), 'dastak', 'dastak_done', 'dastak');

  assert.deepEqual(s.calls, [DUPLICATE, analyse()]);
  assert.deepEqual(s.voice.spoken, [
    SAY.ready,
    SAY.stillOpen,
    SAY.checking,
    good.summarySpoken,
    SAY.stillOpen,
  ]);
});

test('analyse failure speaks the message and stays in the visit', async (t) => {
  const spoken = "Couldn't check the visit. Say Dastak done again.";
  const good = result();
  const s = await shift(t, {
    '/api/duplicate/check': [CLEAR],
    '/api/visit/analyse': [[502, { error: spoken, spoken }], 'offline', [200, good]],
  });
  await s.run('dastak', say(TALK), 'dastak_done');
  assert.equal(s.flow.screen.state, 'visit');
  await s.run('dastak_done', 'dastak_done');

  const second = analyse();
  second[1].frames = Array(15).fill(TEST_IMAGE);
  assert.deepEqual(s.calls, [DUPLICATE, analyse(), second, second]);
  assert.deepEqual(s.voice.spoken, [
    SAY.ready,
    SAY.checking,
    spoken,
    SAY.checking,
    SAY.analyseFailed,
    SAY.checking,
    good.summarySpoken,
  ]);
});

test("a result that names nobody does not replace the last round's", async (t) => {
  const one = result({ gaps: ['How old is Arjun?'] });
  const empty = result({ gaps: ['Please say Dastak done again.'], people: 0 });
  const s = await shift(t, {
    '/api/duplicate/check': [CLEAR],
    '/api/visit/analyse': [[200, one], [200, empty], [200, result()]],
  });
  await s.run('dastak', say(TALK), 'dastak_done', 'dastak_done', 'dastak_done');

  assert.deepEqual(s.calls.at(-1), analyse({ round: 3 }, one));
});

for (const [name, reply] of [
  ['fails', 'offline'],
  ['is too slow', 'hang'],
  ['errors', [500, {}]],
]) {
  test(`the duplicate check ${name}: carry on as clear`, async (t) => {
    const s = await shift(t, { '/api/duplicate/check': [reply] });
    await s.run('dastak');

    assert.deepEqual(s.calls, [DUPLICATE]);
    assert.deepEqual(s.voice.spoken, [SAY.ready]);
    assert.deepEqual(s.voice.tones, ['start']);
    assert.equal(s.flow.screen.state, 'visit');
  });
}

test('no GPS fix: no duplicate check, and done waits for one', async (t) => {
  const good = result();
  const s = await shift(t, { '/api/visit/analyse': [[200, good]] });
  s.camera.fix = null;
  await s.run('dastak', say(TALK), 'dastak_done');
  assert.deepEqual(s.calls, []);
  assert.deepEqual(s.voice.spoken, [SAY.ready, SAY.checking, SAY.noGpsDone]);

  s.camera.fix = STUB_GPS;
  await s.run('dastak_done');
  const sent = analyse();
  sent[1].frames = Array(15).fill(TEST_IMAGE);
  assert.deepEqual(s.calls, [sent]);
});

/** A GPS that answers only after `ms`, as a cold one does at the first door after idle. */
const slowFix = (camera, ms) => {
  camera.getGps = () => new Promise((resolve) => setTimeout(() => resolve({ ...STUB_GPS }), ms));
};

test('a fix slower than the wait still gets the duplicate check, and a match still asks (#300)', async (t) => {
  const s = await shift(t, { '/api/duplicate/check': [POSSIBLE] });
  slowFix(s.camera, 90);
  await s.run('dastak');
  // The visit began without waiting for the fix.
  assert.deepEqual(s.calls, []);
  assert.equal(s.voice.tones.at(-1), 'start');

  await pause();
  assert.deepEqual(s.calls, [DUPLICATE]);
  assert.equal(s.flow.screen.state, 'duplicate');
  assert.equal(s.voice.spoken.at(-1), MATCH);

  await s.run('dastak_new_house');
  assert.equal(s.flow.screen.state, 'visit');
});

test('a late fix that finds nothing lets the visit carry on unasked', async (t) => {
  const good = result();
  const s = await shift(t, {
    '/api/duplicate/check': [CLEAR],
    '/api/visit/analyse': [[200, good]],
    '/api/visit/confirm': [SAVED],
  });
  const filed = [];
  s.flow.deps.log = { start() {}, dropped() {}, filed: (log) => filed.push(log) };
  slowFix(s.camera, 90);
  await s.run('dastak', say(TALK), 'dastak_done', 'dastak_confirm');
  assert.deepEqual(s.calls[0], DUPLICATE);
  assert.deepEqual(s.voice.spoken, [SAY.ready, SAY.checking, good.summarySpoken, SAY.saved]);
  assert.equal(filed[0].duplicateCheck, 'late clear');
});

test('a late match while she talks waits for "Dastak done", is asked once, before any must-fix (#314)', async (t) => {
  const fix = result({ gaps: ['Must fix: say the age.'] });
  const s = await shift(t, {
    '/api/duplicate/check': [POSSIBLE],
    '/api/visit/analyse': [[200, fix], [200, fix]],
  });
  slowFix(s.camera, 90);
  await s.run('dastak', say(TALK));
  await pause();
  // The match came back while she was talking: nothing said over her.
  assert.deepEqual(s.calls, [DUPLICATE]);
  assert.deepEqual(s.voice.spoken, [SAY.ready]);
  assert.equal(s.flow.screen.state, 'visit');

  await s.run('dastak_done');
  assert.deepEqual(s.voice.spoken, [SAY.ready, MATCH], 'asked before any check');
  assert.equal(s.flow.screen.state, 'duplicate');
  assert.deepEqual(s.calls, [DUPLICATE]);

  // The answer goes straight on to the check she asked for.
  await s.run('dastak_new_house');
  assert.deepEqual(s.voice.spoken, [SAY.ready, MATCH, SAY.checking, 'Must fix: say the age.']);
  await s.run('dastak_done');
  assert.equal(s.voice.spoken.filter((line) => line === MATCH).length, 1, 'never asked again');
  assert.equal(s.calls.filter(([url]) => url === '/api/visit/analyse').length, 2);
});

test('a late match held for "Dastak done" and answered revisit links the household', async (t) => {
  const s = await shift(t, {
    '/api/duplicate/check': [[200, { status: 'possible_match', spoken: MATCH, match: { householdId: 'hh-7' } }]],
    '/api/visit/analyse': [[200, result()]],
  });
  slowFix(s.camera, 90);
  await s.run('dastak', say(TALK));
  await pause();
  await s.run('dastak_done', 'dastak_revisit');
  assert.deepEqual(s.voice.spoken, [SAY.ready, MATCH, SAY.checkDosed, SAY.checking, result().summarySpoken]);
  assert.equal(s.calls.at(-1)[1].householdId, 'hh-7');
});

test('a late match after "Dastak done" is not asked', async (t) => {
  const good = result();
  const s = await shift(t, {
    '/api/duplicate/check': [POSSIBLE],
    '/api/visit/analyse': [[200, good]],
  });
  slowFix(s.camera, 200);
  await s.run('dastak', say(TALK), 'dastak_done');
  await pause();
  await pause();
  await pause();
  assert.ok(!s.calls.some(([url]) => url === '/api/duplicate/check'));
  assert.ok(!s.voice.spoken.includes(MATCH));
});

test('no GPS fix: skip waits for one', async (t) => {
  const s = await shift(t);
  s.camera.fix = null;
  await s.run('dastak', ['dastak_skip', say('Nobody home. The head is Rao.')]);

  assert.deepEqual(s.calls, []);
  assert.deepEqual(s.voice.spoken, [SAY.ready, SAY.noGpsSkip]);
  assert.equal(s.flow.screen.state, 'visit');
});

test('"done" with nothing heard sends nothing', async (t) => {
  const s = await shift(t, { '/api/duplicate/check': [CLEAR] });
  await s.run('dastak', 'dastak_done');

  assert.deepEqual(s.calls, [DUPLICATE]);
  assert.deepEqual(s.voice.spoken, [SAY.ready, SAY.nothingHeard]);
});

test('with no visit open, every command but "Dastak" is ignored', async (t) => {
  const s = await shift(t);
  await s.run('dastak_confirm', 'dastak_cancel', 'dastak_done', 'dastak_skip', 'dastak_revisit', 'dastak_new_house');

  assert.deepEqual(s.calls, []);
  assert.deepEqual(s.voice.spoken, [SAY.ready]);
  assert.equal(s.flow.screen.state, 'idle');
});

test('a camera problem mid-visit is held until the worker has finished talking', async (t) => {
  const good = result();
  const s = await shift(t, { '/api/duplicate/check': [CLEAR], '/api/visit/analyse': [[200, good]] });
  await s.run('dastak', say(TALK));
  s.camera.fail('Camera stopped. Trying again.');
  s.camera.fail('Camera stopped. Trying again.');
  await pause();
  assert.deepEqual(s.voice.spoken, [SAY.ready]);

  await s.run('dastak_done');
  assert.deepEqual(s.voice.spoken, [
    SAY.ready,
    SAY.checking,
    good.summarySpoken,
    'Camera stopped. Trying again.',
  ]);
});

test('a blocked microphone leaves the Start button to be tapped again', async (t) => {
  class Blocked extends Voice {
    async start() {
      this.emit('error', 'Microphone blocked.');
      return false;
    }
  }
  const voice = new Blocked();
  const flow = new VisitFlow({ voice, camera: new Camera(), fetch: () => assert.fail() });
  t.after(() => voice.stop());

  assert.equal(await flow.startShift(), false);
  assert.equal(flow.screen.state, 'off');
  assert.deepEqual(voice.spoken, ['Microphone blocked.']);
});

test('a filed visit is reported for the test log, a cancelled one is not', async (t) => {
  const good = result();
  const s = await shift(t, { '/api/visit/analyse': [[200, good]], '/api/visit/confirm': [SAVED] });
  const seen = [];
  const filed = [];
  s.flow.deps.log = {
    start: () => seen.push('start'),
    dropped: () => seen.push('dropped'),
    filed: (log) => {
      seen.push('filed');
      filed.push(log);
    },
  };

  await s.run('dastak', say(TALK), 'dastak_cancel');
  assert.equal(filed.length, 0);

  await s.run('dastak', say(TALK), 'dastak_done', 'dastak_confirm');
  assert.deepEqual(seen, ['start', 'dropped', 'start', 'filed']);
  assert.equal(filed[0].outcome, 'Visit saved');
  assert.equal(filed[0].transcript, TALK);
  assert.deepEqual(filed[0].said, [SAY.checking, good.summarySpoken]);
  assert.equal(filed[0].frames.length, 10);
  // No reply was set up for the check, so the phone heard nothing back.
  assert.equal(filed[0].duplicateCheck, 'no answer');
});

test('the test log names the phone voice each spoken line was said in (#455)', async (t) => {
  const good = result();
  const s = await shift(t, { '/api/visit/analyse': [[200, good]], '/api/visit/confirm': [SAVED] });
  // The real engine passes on the voice browser.ts reports; the stub reports none.
  const emit = s.voice.emit.bind(s.voice);
  s.voice.emit = (name, value) =>
    emit(name, name === 'said' ? { ...value, voice: 'English India' } : value);
  const filed = [];
  s.flow.deps.log = { start() {}, dropped() {}, filed: (log) => filed.push(log) };

  await s.run('dastak', say(TALK), 'dastak_done', 'dastak_confirm');
  assert.deepEqual(filed[0].voices, [
    { line: SAY.checking, voice: 'English India' },
    { line: good.summarySpoken, voice: 'English India' },
  ]);
});

test('after a failed "done", confirm does not file the earlier all clear', async (t) => {
  const good = result();
  const s = await shift(t, {
    '/api/visit/analyse': [[200, good], 'offline', [200, good]],
    '/api/visit/confirm': [SAVED],
  });
  await s.run('dastak', say(TALK), 'dastak_done');
  await s.run(say('One more child, Diya.'), 'dastak_done', 'dastak_confirm');
  assert.equal(s.voice.spoken.at(-1), SAY.doneAgain);
  assert.ok(s.calls.every(([url]) => url !== '/api/visit/confirm'));
  assert.equal(s.flow.screen.allClear, false);

  await s.run('dastak_done', 'dastak_confirm');
  assert.equal(s.flow.screen.lastSave, 'Visit saved');
});

test('after "could not process", confirm asks for "done" again', async (t) => {
  const failed = {
    ...result({ people: 0 }),
    allClear: false,
    gaps: [{ type: 'evidence', blocking: true, priority: 1, spoken: 'I could not process this visit.' }],
  };
  const s = await shift(t, { '/api/visit/analyse': [[200, failed]] });
  await s.run('dastak', say(TALK), 'dastak_done', 'dastak_confirm');
  assert.equal(s.voice.spoken.at(-1), SAY.doneAgain);
});

test('a line the earphone could not say is marked on the screen and listed in the test log', async (t) => {
  const good = result();
  const s = await shift(t, { '/api/visit/analyse': [[200, good]], '/api/visit/confirm': [SAVED] });
  const filed = [];
  s.flow.deps.log = { start() {}, dropped() {}, filed: (log) => filed.push(log) };
  // "Checking" goes unheard; the readback is heard.
  const speak = s.voice.speak.bind(s.voice);
  s.voice.speak = async (text) => {
    await speak(text);
    if (text === SAY.checking) s.voice.emit('said', { text, heard: false });
  };
  const shown = [];
  const onChange = s.flow.deps.onChange;
  s.flow.deps.onChange = (screen) => {
    onChange?.(screen);
    if (screen.said === SAY.checking) shown.push(screen.saidHeard);
  };
  await s.run('dastak', say(TALK), 'dastak_done');
  assert.ok(shown.includes(null), 'not marked while being said');
  assert.equal(shown.at(-1), false);
  assert.equal(s.flow.screen.said, good.summarySpoken);
  assert.equal(s.flow.screen.saidHeard, true);
  await s.run('dastak_confirm');
  assert.deepEqual(filed[0].unheard, [SAY.checking]);
});

// --- Between visits: the mic stays open, nothing is kept. ---

/** Made-up, as in every fixture: said in the street after a visit closed. */
const STREET = 'Ravi Menon next door has had a fever since Monday.';

/** Everything that left the flow: server calls, test-log entries, screens and the engine's buffer. */
function watch(s) {
  const log = { events: [], filed: [] };
  s.flow.deps.log = {
    start: () => log.events.push('start'),
    dropped: () => log.events.push('dropped'),
    filed: (entry) => (log.events.push('filed'), log.filed.push(entry)),
  };
  const screens = [];
  s.flow.deps.onChange = (screen) => screens.push(screen);
  const leaked = () =>
    [JSON.stringify(s.calls), JSON.stringify(log.filed), JSON.stringify(screens), s.voice.transcript].some(
      (text) => /fever|Ravi/.test(text),
    );
  return { log, screens, leaked };
}

const CLOSES = {
  confirm: { steps: ['dastak', say(TALK), 'dastak_done', 'dastak_confirm'], closing: SAY.saved, logged: 'filed' },
  skip: { steps: ['dastak', ['dastak_skip', say('Nobody home. The head is Fernandes.')]], closing: SAY.saved, logged: 'filed' },
  cancel: { steps: ['dastak', say(TALK), 'dastak_cancel'], closing: SAY.cancelled, logged: 'dropped' },
};

for (const [how, close] of Object.entries(CLOSES)) {
  test(`after ${how}, words said before the next "Dastak" reach nothing`, async (t) => {
    const good = result();
    const s = await shift(t, {
      '/api/visit/analyse': [[200, good], [200, good]],
      '/api/visit/confirm': [SAVED, SAVED],
      '/api/visit/skip': [SAVED],
    });
    const { log, leaked } = watch(s);

    await s.run(...close.steps);
    assert.equal(s.flow.screen.state, 'idle');
    assert.equal(s.flow.screen.heard, '', 'the closed visit is off the screen');
    assert.equal(s.voice.spoken.at(-1), close.closing);
    assert.deepEqual(log.events, ['start', close.logged], 'the test-log recording stopped');
    const { starts, stops } = s.camera;
    assert.equal(stops, starts, 'photo capture stopped');

    // In the street, and a stray command: neither opens, keeps or says anything.
    const spoken = s.voice.spoken.length;
    const calls = s.calls.length;
    await s.run(say(STREET), 'dastak_done', ['dastak_confirm', say(STREET)]);
    assert.equal(s.voice.spoken.length, spoken);
    assert.equal(s.calls.length, calls);
    assert.equal(s.camera.starts, starts);
    assert.deepEqual(log.events, ['start', close.logged]);
    assert.equal(leaked(), false);

    // The next door starts empty: its own words, its own photos.
    const next = 'Namaste, who lives here?';
    await s.run('dastak', say(next), 'dastak_done', 'dastak_confirm');
    assert.deepEqual(log.events, ['start', close.logged, 'start', 'filed']);
    const filed = log.filed.at(-1);
    assert.equal(filed.transcript, next);
    assert.equal(filed.frames.length, 10, 'one round of photos, none from the last door');
    assert.deepEqual(s.calls.at(-2), analyse({ id: 'visit-2', transcript: next }));
    assert.equal(leaked(), false);
  });
}

test('"Dastak, who lives here?": words after "Dastak" open the visit, words before it are dropped', async (t) => {
  const s = await shift(t, { '/api/visit/analyse': [[200, result()]] });
  const { leaked } = watch(s);
  await s.run([say(STREET), 'dastak', say('who lives here?')], 'dastak_done');

  assert.deepEqual(s.calls.at(-1), analyse({ transcript: 'who lives here?' }));
  assert.equal(leaked(), false);
});

test('revisit and new house start the visit, so its words are kept', async (t) => {
  for (const choice of ['dastak_revisit', 'dastak_new_house']) {
    const s = await shift(t, { '/api/duplicate/check': [POSSIBLE], '/api/visit/analyse': [[200, result()]] });
    await s.run('dastak', choice, say(TALK), 'dastak_done');
    assert.equal(s.flow.screen.heard, TALK);
    assert.equal(s.calls.at(-1)[1].transcript, TALK);
  }
});

test('the closing lines are the ones in config/sops/smc.json', async () => {
  const { readFile } = await import('node:fs/promises');
  const smc = JSON.parse(await readFile(new URL('../../config/sops/smc.json', import.meta.url), 'utf8'));
  for (const key of ['saved', 'cancelled', 'cancelledAfterFailedSave', 'confirmToSave', 'answerDuplicateFirst']) {
    assert.equal(SAY[key], smc.lines.close[key].spoken, key);
  }
});

// --- Reminders already read go back every round. ---

test('the reminders already read are sent every round, even after a result that named nobody', async (t) => {
  const [a, b, c, d] = ['Give the health talk.', 'Tell the family about fever.', 'Ask who lives here.', 'Ask the family to keep the empty blister packs.'];
  const named = { ...result(), remindersHeard: [a, b] };
  const nameless = { ...result({ people: 0 }), remindersHeard: [a, b, c, d] };
  const failed = {
    ...result({ people: 0 }),
    allClear: false,
    gaps: [{ type: 'evidence', blocking: true, priority: 1, spoken: 'I could not process this visit.' }],
    remindersHeard: [],
  };
  const s = await shift(t, { '/api/visit/analyse': [[200, named], [200, nameless], [200, failed], [200, result()]] });
  await s.run('dastak', say(TALK), 'dastak_done', 'dastak_done', 'dastak_done', 'dastak_done');

  const bodies = s.calls.filter(([url]) => url === '/api/visit/analyse').map(([, body]) => body);
  assert.equal(bodies.length, 4);
  assert.equal(bodies[0].remindersHeard, undefined, 'nothing read yet');
  assert.deepEqual(bodies[1].remindersHeard, [a, b]);
  // The nameless result is not kept as `previous`, but its list is.
  assert.deepEqual(bodies[2].previous, named);
  assert.deepEqual(bodies[2].remindersHeard, [a, b, c, d]);
  // A "could not process" answer loses none of them.
  assert.deepEqual(bodies[3].remindersHeard, [a, b, c, d]);
});

// --- One thing at a time (#314): what confirm says. ---

test('with nothing left but reminders, nothing is said after them', async (t) => {
  const advised = {
    ...result({ summary: '' }),
    gaps: [{ blocking: false, priority: 1, spoken: 'Reminders:' }, { blocking: false, priority: 3, spoken: 'Give the health talk.' }],
  };
  const s = await shift(t, { '/api/duplicate/check': [CLEAR], '/api/visit/analyse': [[200, advised]] });
  await s.run('dastak', say(TALK), 'dastak_done');
  assert.deepEqual(s.voice.spoken, [SAY.ready, SAY.checking, 'Reminders:', 'Give the health talk.']);
});

test('confirm reads reminders never heard, two at a time, and saves once all were heard', async (t) => {
  const [a, b, c] = ['Give the health talk.', 'Tell the family about fever.', 'Ask them to keep the blister packs.'];
  // A must-fix kept every reminder back; it was fixed, and the round after named none of them.
  const good = { ...result(), remindersOpen: [a, b, c], remindersHeard: [] };
  const s = await shift(t, {
    '/api/duplicate/check': [CLEAR],
    '/api/visit/analyse': [[200, good]],
    '/api/visit/confirm': [SAVED],
  });
  await s.run('dastak', say(TALK), 'dastak_done', 'dastak_confirm');
  assert.deepEqual(s.voice.spoken.slice(-3), [a, b, SAY.confirmToSave]);
  assert.ok(!s.calls.some(([url]) => url === '/api/visit/confirm'), 'not saved yet');

  await s.run('dastak_confirm');
  assert.deepEqual(s.voice.spoken.slice(-2), [c, SAY.confirmToSave]);
  assert.ok(!s.calls.some(([url]) => url === '/api/visit/confirm'), 'not saved yet');

  await s.run('dastak_confirm');
  assert.deepEqual(s.calls.at(-1), confirm({}, good));
  assert.equal(s.voice.spoken.at(-1), SAY.saved);
});

test('confirm saves straight away when every reminder was heard, acted on or not', async (t) => {
  const [a, b] = ['Give the health talk.', 'Tell the family about fever.'];
  const good = { ...result({ summary: '' }), remindersOpen: [a, b], remindersHeard: [a, b] };
  const s = await shift(t, {
    '/api/duplicate/check': [CLEAR],
    '/api/visit/analyse': [[200, good]],
    '/api/visit/confirm': [SAVED],
  });
  await s.run('dastak', say(TALK), 'dastak_done', 'dastak_confirm');
  assert.deepEqual(s.calls.at(-1), confirm({}, good));
  assert.equal(s.voice.spoken.at(-1), SAY.saved);
});

test('the confirm-time reminders count as heard in the next round', async (t) => {
  const [a, b] = ['Give the health talk.', 'Tell the family about fever.'];
  const good = { ...result(), remindersOpen: [a, b], remindersHeard: [] };
  const s = await shift(t, {
    '/api/duplicate/check': [CLEAR],
    '/api/visit/analyse': [[200, good], [200, good]],
  });
  await s.run('dastak', say(TALK), 'dastak_done', 'dastak_confirm', 'dastak_done');
  assert.deepEqual(s.calls.at(-1)[1].remindersHeard, [a, b]);
});

// ---------------------------------------------------------------------------
// Earphone sounds (#445)
// ---------------------------------------------------------------------------

const ALL_SOUNDS = { enabled: true, processing: true, saved: true, failed: true };
/** `shift` with sounds: the same arguments, then the settings. */
const withSounds = (t, replies, sounds = ALL_SOUNDS, timings = {}) =>
  shift(t, replies, timings, undefined, 0, sounds);
const COULD_NOT = 'I could not process this visit. Please say Dastak done again.';
const couldNotProcess = {
  ...result({ people: 0, summary: COULD_NOT }),
  gaps: [{ type: 'evidence', blocking: true, priority: 1, spoken: COULD_NOT }],
  allClear: false,
};

test('sounds on: no "Checking", a saved chime just before "Saved" in place of the saved tone', async (t) => {
  const good = result();
  const s = await withSounds(t, {
    '/api/duplicate/check': [CLEAR],
    '/api/visit/analyse': [[200, good]],
    '/api/visit/confirm': [SAVED],
  });
  await s.run('dastak', say(TALK), 'dastak_done', 'dastak_confirm');

  assert.deepEqual(s.voice.spoken, [SAY.ready, good.summarySpoken, SAY.saved]);
  assert.deepEqual(s.voice.timeline.slice(-2), ['sound:saved', `say:${SAY.saved}`]);
  // The command-heard tones are unchanged; only the old saved tone gives way to the chime.
  assert.deepEqual(s.voice.tones, ['start', 'briefing_done', 'briefing_done']);
  assert.equal(s.voice.tickStarts, 2, 'once for the brain, once for the save');
  assert.equal(s.voice.ticking, false, 'no tick left running at the next door');
});

test('the tick runs while the brain is asked, and a command then restarts it instead of a line', async (t) => {
  const s = await withSounds(t, {
    '/api/duplicate/check': [CLEAR],
    '/api/visit/analyse': ['hang'],
  }, ALL_SOUNDS, { analyseMs: 10_000 });
  await s.run('dastak', say(TALK), 'dastak_done');
  assert.equal(s.flow.screen.state, 'analysing');
  assert.equal(s.voice.ticking, true);
  s.voice.stopTicking();
  await s.run('dastak_done', 'dastak_confirm');
  assert.deepEqual(s.voice.spoken, [SAY.ready], 'no "Checking" nor "Still checking"');
  assert.equal(s.voice.ticking, true, 'ticking again');
  await s.run('dastak_cancel');
  assert.equal(s.voice.ticking, false, 'cancel ends the tick');
  assert.deepEqual(s.voice.spoken, [SAY.ready, SAY.cancelled]);
});

test('the tick runs while a skip is saved, and "Still saving" gives way to it', async (t) => {
  const s = await withSounds(t, {
    '/api/duplicate/check': [CLEAR],
    '/api/visit/skip': ['hang'],
  }, ALL_SOUNDS, { saveMs: 10_000 });
  await s.run('dastak', say('Nobody home, the house is closed. Head is Ramesh Kumar.'), 'dastak_skip');
  await pause();
  assert.equal(s.flow.screen.state, 'saving');
  assert.equal(s.voice.ticking, true);
  await s.run('dastak_confirm');
  assert.ok(!s.voice.spoken.includes(SAY.stillSaving));
});

test('the door check keeps its spoken "Still checking": it has no tick', async (t) => {
  const s = await withSounds(t, { '/api/duplicate/check': ['hang'] }, ALL_SOUNDS, { duplicateMs: 500 });
  s.voice.command('dastak');
  await pause();
  s.voice.command('dastak_done');
  await pause();
  assert.deepEqual(s.voice.spoken, [SAY.ready, SAY.stillChecking]);
  assert.equal(s.voice.tickStarts, 0);
});

test('a failed buzz comes just before every spoken failure', async (t) => {
  const good = result();
  const s = await withSounds(t, {
    '/api/duplicate/check': [CLEAR],
    '/api/visit/analyse': ['offline', [200, couldNotProcess], [200, good]],
    '/api/visit/confirm': [DOWN, 'offline', DOWN, DOWN],
  });
  await s.run('dastak', say(TALK), 'dastak_done', 'dastak_done', 'dastak_done', 'dastak_confirm');
  s.voice.emit('error', 'Signal lost, reconnecting');
  await pause();

  const failures = [SAY.analyseFailed, COULD_NOT, HCM_DOWN, SAY.confirmFailed, 'Signal lost, reconnecting'];
  for (const line of failures) {
    const at = s.voice.timeline.indexOf(`say:${line}`);
    assert.ok(at > 0, line);
    assert.equal(s.voice.timeline[at - 1], 'sound:failed', line);
  }
  assert.equal(s.voice.timeline.filter((item) => item === 'sound:failed').length, failures.length);
  assert.equal(s.voice.timeline.indexOf(`say:${good.summarySpoken}`) > 0, true);
  assert.notEqual(s.voice.timeline[s.voice.timeline.indexOf(`say:${good.summarySpoken}`) - 1], 'sound:failed');
});

test('each sound turns off alone; processing off brings back its spoken lines', async (t) => {
  const good = result();
  const replies = () => ({
    '/api/duplicate/check': [CLEAR],
    '/api/visit/analyse': ['hang', [200, good]],
    '/api/visit/confirm': [SAVED],
  });
  const steps = ['dastak', say(TALK), 'dastak_done', 'dastak_done', 'dastak_done', 'dastak_confirm'];
  const timings = { analyseMs: 100 };

  const noTick = await withSounds(t, replies(), { ...ALL_SOUNDS, processing: false }, timings);
  await noTick.run(...steps);
  await pause();
  assert.equal(noTick.voice.tickStarts, 0);
  assert.ok(noTick.voice.spoken.includes(SAY.checking));
  assert.ok(noTick.voice.spoken.includes(SAY.stillChecking));
  assert.ok(noTick.voice.timeline.includes('sound:saved'));
  assert.ok(noTick.voice.timeline.includes('sound:failed'));

  const noChime = await withSounds(t, replies(), { ...ALL_SOUNDS, saved: false }, timings);
  await noChime.run(...steps);
  await pause();
  assert.ok(!noChime.voice.timeline.includes('sound:saved'));
  assert.equal(noChime.voice.tones.at(-1), 'saved', 'the old saved tone is back');
  assert.ok(noChime.voice.timeline.includes('sound:failed'));

  const noBuzz = await withSounds(t, replies(), { ...ALL_SOUNDS, failed: false }, timings);
  await noBuzz.run(...steps);
  await pause();
  assert.ok(!noBuzz.voice.timeline.includes('sound:failed'));
  assert.ok(noBuzz.voice.spoken.includes(SAY.analyseFailed));
  assert.ok(noBuzz.voice.timeline.includes('sound:saved'));
});

test('campaign off, or this phone off, gives exactly what no sounds gave', async (t) => {
  const good = result();
  const replies = () => ({
    '/api/duplicate/check': [CLEAR],
    '/api/visit/analyse': ['offline', [200, good]],
    '/api/visit/confirm': [DOWN, DOWN, SAVED],
  });
  const steps = ['dastak', say(TALK), 'dastak_done', 'dastak_done', 'dastak_confirm', 'dastak_done'];
  const heard = async (sounds) => {
    const s = await shift(t, replies(), {}, undefined, 0, sounds);
    await s.run(...steps);
    s.voice.emit('error', 'Signal lost, reconnecting');
    await pause();
    return { spoken: s.voice.spoken, tones: s.voice.tones, timeline: s.voice.timeline, ticks: s.voice.tickStarts };
  };
  const before = await heard(undefined);
  assert.deepEqual(before.ticks, 0);
  assert.ok(before.spoken.includes(SAY.checking));
  for (const settings of [
    SOUNDS_OFF,
    effectiveSounds({ ...ALL_SOUNDS, enabled: false }, null),
    effectiveSounds(ALL_SOUNDS, 'off'),
  ]) {
    assert.deepEqual(await heard(settings), before, JSON.stringify(settings));
  }
});

// ---------------------------------------------------------------------------
// "Revisit or new house" at most once a visit (#461)
// ---------------------------------------------------------------------------

test('duplicateAnswerIn: an answer in a segment, or after a "Dastak" said alone', () => {
  assert.equal(duplicateAnswerIn('Dastak new house.', false), 'new_house');
  assert.equal(duplicateAnswerIn('Okay, Dastak revisit, she is at home', false), 'revisit');
  assert.equal(duplicateAnswerIn('New house.', true), 'new_house');
  assert.equal(duplicateAnswerIn('Revisit', true), 'revisit');
  assert.equal(duplicateAnswerIn('New house.', false), null, 'not without a Dastak');
  assert.equal(duplicateAnswerIn('They built a new house last year', true), null, 'only at the start');
  assert.equal(duplicateAnswerIn('Say Dastak revisit or Dastak new house.', false), null, 'the question heard back');
  assert.equal(duplicateAnswerIn('Dastak.', true), null);
});

test('the answer in the same segment as other words is recorded once (#461)', async (t) => {
  const s = await shift(t, { '/api/duplicate/check': [POSSIBLE] });
  await s.run('dastak', [say('Okay Dastak new house, she is at home'), 'dastak_new_house']);
  assert.equal(s.flow.screen.state, 'visit');
  assert.deepEqual(s.voice.tones, ['start'], 'the visit began once');
});

test('"Dastak" fired early, then the segment "Dastak new house": the answer counts (#461)', async (t) => {
  const s = await shift(t, { '/api/duplicate/check': [POSSIBLE] });
  // The engine acted on the bare "Dastak" from a partial, so it sends no second command.
  await s.run('dastak', 'dastak', say('Dastak new house.'));
  assert.equal(s.flow.screen.state, 'visit');
});

test('"Dastak" and "revisit" split into two segments: the answer counts and links the household (#461)', async (t) => {
  const s = await shift(t, {
    '/api/duplicate/check': [[200, { status: 'possible_match', spoken: MATCH, match: { householdId: 'hh-7' } }]],
    '/api/visit/analyse': [[200, result()]],
  });
  await s.run('dastak', [say('Dastak.'), 'dastak'], say('Revisit.'));
  assert.equal(s.flow.screen.state, 'visit');
  assert.deepEqual(s.voice.spoken, [SAY.ready, MATCH, SAY.checkDosed]);
  await s.run(say(TALK), 'dastak_done');
  assert.equal(s.calls.at(-1)[1].householdId, 'hh-7');
});

test('"new house" without a "Dastak" before it, or after other words, is not an answer (#461)', async (t) => {
  const s = await shift(t, { '/api/duplicate/check': [POSSIBLE] });
  await s.run('dastak', say('New house.'));
  assert.equal(s.flow.screen.state, 'duplicate');
  await s.run('dastak', say('Hello, how are you?'), say('New house.'));
  assert.equal(s.flow.screen.state, 'duplicate');
});

test('the question heard back from the earphone is not an answer (#461)', async (t) => {
  const s = await shift(t, { '/api/duplicate/check': [POSSIBLE] });
  await s.run('dastak', say(MATCH));
  assert.equal(s.flow.screen.state, 'duplicate');
});

test('a late match asked at once and answered is never asked again, and the check runs once (#461)', async (t) => {
  const fix = result({ gaps: ['Must fix: say the age.'] });
  const s = await shift(t, {
    '/api/duplicate/check': [POSSIBLE, POSSIBLE],
    '/api/visit/analyse': [[200, fix], [200, result()]],
  });
  slowFix(s.camera, 90);
  await s.run('dastak');
  await pause();
  assert.equal(s.flow.screen.state, 'duplicate');
  await s.run('dastak_new_house', say(TALK), 'dastak_done', say('He is 18 months.'), 'dastak_done');
  assert.equal(s.voice.spoken.filter((line) => line === MATCH).length, 1);
  assert.equal(s.calls.filter(([url]) => url === '/api/duplicate/check').length, 1);
  assert.equal(s.flow.screen.allClear, true);
});

test('a late match held for "Dastak done" and not answered there goes on at the next done, never asked again (#461)', async (t) => {
  const s = await shift(t, {
    '/api/duplicate/check': [POSSIBLE],
    '/api/visit/analyse': [[200, result()]],
  });
  slowFix(s.camera, 90);
  await s.run('dastak', say(TALK));
  await pause();
  await s.run('dastak_done');
  assert.deepEqual(s.voice.spoken, [SAY.ready, MATCH]);
  await s.run(say('Um, yes.'), 'dastak_done');
  assert.deepEqual(s.voice.spoken, [SAY.ready, MATCH, SAY.checking, result().summarySpoken]);
  assert.equal(s.calls.filter(([url]) => url === '/api/visit/analyse').length, 1);
});

test('the ?log= record carries the question: asked, answered, answer and when (#461)', async (t) => {
  const good = result();
  let clock = Date.parse(NOW);
  const s = await shift(
    t,
    { '/api/duplicate/check': [POSSIBLE], '/api/visit/analyse': [[200, good]], '/api/visit/confirm': [SAVED] },
    {},
    () => new Date(clock),
  );
  const filed = logged(s);
  await s.run('dastak');
  clock += 4000;
  await s.run('dastak_new_house', say(TALK), 'dastak_done', 'dastak_confirm');
  assert.deepEqual(filed[0].duplicateQuestion, {
    asked: true,
    askedAt: NOW,
    askedAtDone: false,
    answered: true,
    answer: 'new_house',
    answeredAt: new Date(Date.parse(NOW) + 4000).toISOString(),
  });
});

test('the ?log= record says when the question was never asked (#461)', async (t) => {
  const s = await shift(t, {
    '/api/duplicate/check': [CLEAR],
    '/api/visit/analyse': [[200, result()]],
    '/api/visit/confirm': [SAVED],
  });
  const filed = logged(s);
  await s.run('dastak', say(TALK), 'dastak_done', 'dastak_confirm');
  assert.deepEqual(filed[0].duplicateQuestion, { asked: false, answered: false });
});

// ---------------------------------------------------------------------------
// The duplicate check at once, on the position held between doors (#461)
// ---------------------------------------------------------------------------

const HELD = { lat: 12.9718, lng: 77.5949, accuracyM: 12 };

test('a fresh, accurate held position runs the check at once and asks straight away (#461)', async (t) => {
  const s = await shift(t, { '/api/duplicate/check': [POSSIBLE], '/api/visit/analyse': [[200, result()]], '/api/visit/confirm': [SAVED] });
  const filed = logged(s);
  s.camera.held = { gps: HELD, ageMs: 4_000 };
  // The new fix would take far longer than the wait: it is not waited for.
  slowFix(s.camera, 1_000);
  s.voice.command('dastak');
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(s.calls, [['/api/duplicate/check', HELD]], 'sent at once, on the held position');
  assert.equal(s.flow.screen.state, 'duplicate');
  assert.equal(s.voice.spoken.at(-1), MATCH);
  await s.run('dastak_new_house', say(TALK));
  await new Promise((resolve) => setTimeout(resolve, 1_050));
  await s.run('dastak_done', 'dastak_confirm');
  assert.equal(filed[0].duplicateCheckHeldFix, true);
  assert.deepEqual(filed[0].gps, STUB_GPS, 'the visit saves its own fix, not the held one');
  assert.equal(s.calls.filter(([url]) => url === '/api/duplicate/check').length, 1);
});

test('a held position that is clear starts the visit at once (#461)', async (t) => {
  const s = await shift(t, { '/api/duplicate/check': [CLEAR] });
  s.camera.held = { gps: HELD, ageMs: 0 };
  slowFix(s.camera, 1_000);
  s.voice.command('dastak');
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(s.flow.screen.state, 'visit');
  assert.deepEqual(s.voice.tones, ['start']);
});

for (const [name, held] of [
  ['stale (10 s old)', { gps: HELD, ageMs: 10_000 }],
  ['not accurate enough for the radius', { gps: { ...HELD, accuracyM: 31 }, ageMs: 1_000 }],
]) {
  test(`a held position ${name} waits for a new fix, then checks with it (#461)`, async (t) => {
    const s = await shift(t, { '/api/duplicate/check': [POSSIBLE] });
    s.camera.held = held;
    slowFix(s.camera, 25);
    s.voice.command('dastak');
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepEqual(s.calls, [], 'still waiting for the new fix');
    await pause();
    assert.deepEqual(s.calls, [DUPLICATE], 'checked on the new fix');
    assert.equal(s.flow.screen.state, 'duplicate');
  });

  test(`a held position ${name}, and no new fix within the wait: the late check as before (#461)`, async (t) => {
    const s = await shift(t, { '/api/duplicate/check': [POSSIBLE] });
    s.camera.held = held;
    slowFix(s.camera, 90);
    await s.run('dastak');
    assert.deepEqual(s.calls, []);
    assert.equal(s.voice.tones.at(-1), 'start');
    await pause();
    assert.deepEqual(s.calls, [DUPLICATE]);
    assert.equal(s.flow.screen.state, 'duplicate');
  });
}

test('"Dastak" waits up to 3 s for a new fix when no held one will do (#461)', () => {
  assert.equal(TIMINGS.doorFixMs, 3000);
  assert.equal(HELD_FIX.maxAgeMs, 10_000, 'fresh only under 10 s, not the door she just left');
});

test('the held position must be within the duplicate radius in config (#461)', async () => {
  const { readFile } = await import('node:fs/promises');
  const kb = JSON.parse(await readFile(new URL('../../config/tenants/kb.json', import.meta.url), 'utf8'));
  assert.equal(HELD_FIX.maxAccuracyM, kb.duplicateRadiusM);
});

test('location permission off: no held position and no fix, exactly as before (#461)', async (t) => {
  const s = await shift(t, { '/api/duplicate/check': [POSSIBLE] });
  s.camera.fix = null;
  await s.run('dastak');
  await pause();
  assert.deepEqual(s.calls, []);
  assert.equal(s.flow.screen.state, 'visit');
  assert.deepEqual(s.voice.spoken, [SAY.ready]);
});

test('between doors the held position is never read, sent, shown or logged (#461)', async (t) => {
  const s = await shift(t, { '/api/duplicate/check': [CLEAR], '/api/visit/skip': [SAVED] });
  const filed = logged(s);
  const logs = [];
  for (const method of ['log', 'info', 'warn', 'error', 'debug']) {
    t.mock.method(console, method, (...args) => logs.push(args));
  }
  s.camera.held = { gps: HELD, ageMs: 0 };
  await pause();
  await s.run('dastak_done', 'dastak_confirm', 'dastak_skip', 'dastak_cancel');
  assert.equal(s.camera.heldReads, 0, 'not read while idle');
  assert.deepEqual(s.calls, []);
  assert.deepEqual(filed, []);
  assert.ok(!JSON.stringify(s.flow.screen).includes(String(HELD.lat)));
  // After a visit closes, idle again: still never read.
  await s.run('dastak', ['dastak_skip', say('Nobody home. The head is Rao.')]);
  await pause();
  await pause();
  await pause();
  const reads = s.camera.heldReads;
  assert.equal(reads, 1, 'read once, at "Dastak"');
  await pause();
  assert.equal(s.camera.heldReads, reads);
  assert.ok(!JSON.stringify(logs).includes(String(HELD.lat)));
  assert.ok(!JSON.stringify(s.flow.screen).includes(String(HELD.lat)));
});

// ---------------------------------------------------------------------------
// "Dastak confirm" split into "Dastak" and "confirm" (#470)
// ---------------------------------------------------------------------------

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** The real wait, 1.5 s, as on the phone. */
const REAL_WAIT = { commandFollowMs: TIMINGS.commandFollowMs };

test('a bare "Dastak" in an open visit waits 1.5 s for its second word (#470)', () => {
  assert.equal(TIMINGS.commandFollowMs, 1500);
});

test('followingCommand: the second word alone, at the start, or after a "Dastak" that already fired (#470)', () => {
  assert.equal(followingCommand('confirm'), 'dastak_confirm');
  assert.equal(followingCommand('Confirm.'), 'dastak_confirm');
  assert.equal(followingCommand('done, the baby had it'), 'dastak_done');
  assert.equal(followingCommand('Dastak confirm'), 'dastak_confirm');
  assert.equal(followingCommand('skip'), 'dastak_skip');
  assert.equal(followingCommand('cancel'), 'dastak_cancel');
  assert.equal(followingCommand('revisit'), 'dastak_revisit');
  assert.equal(followingCommand('new house'), 'dastak_new_house');
  // Words before it, a bare "Dastak", or nothing to join.
  assert.equal(followingCommand('they are done'), null);
  assert.equal(followingCommand('Dastak'), null);
  assert.equal(followingCommand('Dastak, who lives here?'), null);
  assert.equal(followingCommand(''), null);
  // The earphone's own line heard back names more than one.
  assert.equal(followingCommand('confirm, skip or cancel.'), null);
  assert.equal(followingCommand(SAY.stillOpen), null);
});

test('"Dastak", then "confirm" 0.5 s later: the visit is saved (#470)', async (t) => {
  const good = result();
  const s = await shift(
    t,
    { '/api/duplicate/check': [CLEAR], '/api/visit/analyse': [[200, good]], '/api/visit/confirm': [SAVED] },
    REAL_WAIT,
  );
  const filed = logged(s);
  await s.run('dastak', say(TALK), 'dastak_done');
  s.voice.command('dastak');
  await wait(500);
  s.voice.hear('confirm');
  await pause();

  assert.deepEqual(s.calls, [DUPLICATE, analyse(), confirm({}, good)]);
  assert.deepEqual(s.voice.spoken, [SAY.ready, SAY.checking, good.summarySpoken, SAY.saved]);
  assert.ok(!s.voice.spoken.includes(SAY.stillOpen));
  assert.equal(s.flow.screen.state, 'idle');
  const commands = filed[0].commands.map(({ command, joined }) => [command, joined]);
  assert.deepEqual(commands, [
    ['dastak_done', false],
    ['dastak_confirm', true],
  ]);
  assert.equal(filed[0].commands[1].at, NOW);
});

for (const [word, command] of [
  ['done', 'dastak_done'],
  ['skip', 'dastak_skip'],
  ['cancel', 'dastak_cancel'],
]) {
  test(`"Dastak", then "${word}" 0.5 s later: treated as "Dastak ${word}" (#470)`, async (t) => {
    const good = result();
    const s = await shift(
      t,
      { '/api/duplicate/check': [CLEAR], '/api/visit/analyse': [[200, good]], '/api/visit/skip': [SAVED] },
      REAL_WAIT,
    );
    // Recorded the way the flow acts on the whole command, to compare with.
    const expected = await shift(
      t,
      { '/api/duplicate/check': [CLEAR], '/api/visit/analyse': [[200, good]], '/api/visit/skip': [SAVED] },
    );
    await expected.run('dastak', say(TALK), command);
    await wait(300);

    await s.run('dastak', say(TALK));
    s.voice.command('dastak');
    await wait(500);
    s.voice.hear(word);
    await wait(300);

    assert.ok(!s.voice.spoken.includes(SAY.stillOpen));
    assert.deepEqual(s.voice.spoken, expected.voice.spoken);
    assert.deepEqual(s.calls.map(([url]) => url), expected.calls.map(([url]) => url));
    assert.equal(s.flow.screen.state, expected.flow.screen.state);
  });
}

test('"Dastak" alone in an open visit: today\'s reply, but only after 1.5 s (#470)', async (t) => {
  const s = await shift(t, { '/api/duplicate/check': [CLEAR] }, REAL_WAIT);
  await s.run('dastak', say(TALK));
  s.voice.command('dastak');
  await wait(1300);
  assert.ok(!s.voice.spoken.includes(SAY.stillOpen));
  await wait(400);
  assert.equal(s.voice.spoken.at(-1), SAY.stillOpen);
  assert.equal(s.flow.screen.state, 'visit');
});

test('"Dastak", then other words: no join, today\'s reply after the wait (#470)', async (t) => {
  const s = await shift(t, { '/api/duplicate/check': [CLEAR] }, { commandFollowMs: 150 });
  await s.run('dastak', say(TALK));
  s.voice.command('dastak');
  s.voice.hear('the baby is asleep');
  s.voice.hear('done');
  await wait(250);
  assert.equal(s.voice.spoken.at(-1), SAY.stillOpen);
  assert.equal(s.flow.screen.state, 'visit');
});

test('"Dastak" fired early, then the segment "Dastak confirm": one confirm, not two (#470)', async (t) => {
  const good = result();
  const s = await shift(
    t,
    { '/api/duplicate/check': [CLEAR], '/api/visit/analyse': [[200, good]], '/api/visit/confirm': [SAVED, SAVED] },
    { commandFollowMs: 150 },
  );
  await s.run('dastak', say(TALK), 'dastak_done');
  // The engine acted on "Dastak" from a partial, so the commit sends no second command.
  s.voice.command('dastak');
  s.voice.hear('Dastak confirm.');
  await wait(250);
  assert.equal(s.calls.filter(([url]) => url === '/api/visit/confirm').length, 1);
  assert.equal(s.voice.spoken.at(-1), SAY.saved);
});

test('a fresh "Dastak confirm" after a bare "Dastak" is acted on once (#470)', async (t) => {
  const good = result();
  const s = await shift(
    t,
    { '/api/duplicate/check': [CLEAR], '/api/visit/analyse': [[200, good]], '/api/visit/confirm': [SAVED, SAVED] },
    { commandFollowMs: 150 },
  );
  await s.run('dastak', say(TALK), 'dastak_done');
  s.voice.command('dastak');
  // As the engine sends a whole command: the segment heard, then its command.
  s.voice.emit('heard', 'Dastak confirm.');
  s.voice.command('dastak_confirm');
  await wait(250);
  assert.equal(s.calls.filter(([url]) => url === '/api/visit/confirm').length, 1);
  assert.ok(!s.voice.spoken.includes(SAY.stillOpen));
});

test('the second word in a live partial is joined too (#470)', async (t) => {
  const s = await shift(t, { '/api/duplicate/check': [CLEAR], '/api/visit/skip': [SAVED] }, REAL_WAIT);
  await s.run('dastak', say('House is closed. Head is Suresh.'));
  s.voice.command('dastak');
  await wait(300);
  s.voice.emit('partial', 'Dastak skip');
  await wait(300);
  assert.ok(!s.voice.spoken.includes(SAY.stillOpen));
  assert.ok(['skipping', 'saving', 'idle'].includes(s.flow.screen.state));
});

test('the earphone\'s line heard back after a bare "Dastak" is never a command (#470)', async (t) => {
  const s = await shift(t, { '/api/duplicate/check': [CLEAR] }, { commandFollowMs: 150 });
  await s.run('dastak', say(TALK));
  s.voice.command('dastak');
  s.voice.hear('confirm, skip or cancel.');
  await wait(250);
  assert.equal(s.voice.spoken.at(-1), SAY.stillOpen);
  assert.equal(s.flow.screen.state, 'visit');
});

test('at the door a bare "Dastak" still starts the visit and its check at once (#470)', async (t) => {
  const s = await shift(t, { '/api/duplicate/check': [CLEAR] }, REAL_WAIT);
  s.camera.held = { gps: { ...STUB_GPS }, ageMs: 1000 };
  s.voice.command('dastak');
  assert.equal(s.flow.screen.state, 'checking');
  await pause();
  assert.deepEqual(s.calls.map(([url]) => url), ['/api/duplicate/check']);
  assert.equal(s.flow.screen.state, 'visit');
});

test('"revisit or new house": a split answer still counts at once, not after the wait (#461, #470)', async (t) => {
  const s = await shift(t, { '/api/duplicate/check': [POSSIBLE] }, REAL_WAIT);
  await s.run('dastak', [say('Dastak.'), 'dastak'], say('New house.'));
  assert.equal(s.flow.screen.state, 'visit');
});
