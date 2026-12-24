import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CONSTRAINTS } from '../browser.js';
import { GRAB_EVERY_MS, VisitCamera } from '../camera.js';
import { StubCamera } from '../stub.js';

const flush = () => new Promise((resolve) => setImmediate(resolve));

function fakeEnv(overrides = {}) {
  const env = {
    grabs: 0,
    closed: 0,
    cleared: 0,
    locks: [],
    feedState: 'live',
    page: Object.assign(new EventTarget(), { visibilityState: 'visible' }),
    window: new EventTarget(),
    openCamera: async () => ({
      state: () => env.feedState,
      grab: () => `frame-${env.grabs++}`,
      resume: () => {},
      close: () => env.closed++,
    }),
    geolocation: {
      watchPosition(success, failure) {
        env.gpsSuccess = success;
        env.gpsFailure = failure;
        return 7;
      },
      clearWatch: () => env.cleared++,
    },
    wakeLock: {
      async request() {
        const lock = { released: false, release: async () => void (lock.released = true) };
        env.locks.push(lock);
        return lock;
      },
    },
    ...overrides,
  };
  return env;
}

const fix = (accuracy) => ({ coords: { latitude: 12.9, longitude: 77.5, accuracy } });

function setup(overrides) {
  const env = fakeEnv(overrides);
  const camera = new VisitCamera(env);
  const errors = [];
  camera.onError((error) => errors.push(error));
  return { env, camera, errors };
}

test('asks for the rear camera and never the microphone', () => {
  assert.equal(CONSTRAINTS.audio, false);
  assert.deepEqual(CONSTRAINTS.video.facingMode, { ideal: 'environment' });
});

test('grabs every 1.5 s, samples at stop and releases everything', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const { env, camera, errors } = setup();

  assert.equal(await camera.start(), true);
  for (let i = 0; i < 40; i++) t.mock.timers.tick(GRAB_EVERY_MS);
  const frames = await camera.stop();

  assert.equal(frames.length, 15);
  assert.equal(frames[0], 'frame-0');
  // Start, 40 ticks, and one last grab at stop.
  assert.equal(frames.at(-1), 'frame-41');
  assert.equal(env.closed, 1);
  // The location watch stays on between doors (#461).
  assert.equal(env.cleared, 0);
  assert.equal(env.locks[0].released, true);
  assert.deepEqual(errors, []);
  assert.deepEqual(await camera.stop(), []);

  t.mock.timers.tick(GRAB_EVERY_MS * 4);
  assert.equal(env.grabs, 42);
});

test('a denied camera is spoken, not silent', async () => {
  const { camera, errors } = setup({
    openCamera: async () => Promise.reject(new DOMException('no', 'NotAllowedError')),
  });
  assert.equal(await camera.start(), false);
  assert.equal(await camera.grabDoorwayFrame(), null);
  assert.deepEqual(await camera.stop(), []);
  assert.deepEqual(
    errors.map((e) => e.spoken),
    ['Camera blocked. Allow camera for Dastak in Chrome settings.'],
  );
});

test('a denied location is spoken and getGps gives up at once', async () => {
  const { env, camera, errors } = setup();
  await camera.start();
  const pending = camera.getGps();
  env.gpsFailure({ code: 1 });
  assert.equal(await pending, null);
  assert.equal(errors[0].spoken, 'Location blocked. Allow location for Dastak in Chrome settings.');
  assert.equal(errors.length, 1);
  await camera.stop();
});

test('getGps waits for an accurate fix and keeps the best one after stop', async () => {
  const { env, camera } = setup();
  await camera.start();
  const pending = camera.getGps();
  env.gpsSuccess(fix(80));
  env.gpsSuccess(fix(12));
  assert.deepEqual(await pending, { lat: 12.9, lng: 77.5, accuracyM: 12 });
  env.gpsSuccess(fix(50));
  await camera.stop();
  assert.equal((await camera.getGps()).accuracyM, 12);
});

test('getGps settles for a coarse fix, and reports when there is none', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const { env, camera, errors } = setup();
  await camera.start();

  const nothing = camera.getGps();
  t.mock.timers.tick(4000);
  await flush();
  t.mock.timers.tick(11_000);
  assert.equal(await nothing, null);
  assert.equal(errors[0].code, 'location_unavailable');

  env.gpsSuccess(fix(90));
  const coarse = camera.getGps();
  t.mock.timers.tick(4000);
  assert.equal((await coarse).accuracyM, 90);
  await camera.stop();
});

test('the screen lock is taken again when the page comes back', async () => {
  const { env, camera } = setup();
  await camera.start();
  await flush();
  assert.equal(camera.screenLockHeld, true);

  // Chrome drops the lock when the page is hidden.
  env.page.visibilityState = 'hidden';
  env.locks[0].released = true;
  env.page.dispatchEvent(new Event('visibilitychange'));
  await flush();
  assert.equal(env.locks.length, 1);

  env.page.visibilityState = 'visible';
  env.page.dispatchEvent(new Event('visibilitychange'));
  env.window.dispatchEvent(new Event('focus'));
  await flush();
  assert.equal(env.locks.length, 2);
  assert.equal(camera.screenLockHeld, true);
  await camera.stop();
});

test('a camera that dies mid-visit is reported and reopened', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const { env, camera, errors } = setup();
  await camera.start();
  env.feedState = 'ended';
  t.mock.timers.tick(GRAB_EVERY_MS);
  env.feedState = 'live';
  await flush();
  assert.equal(errors[0].code, 'camera_failed');
  assert.equal(env.closed, 1);
  assert.equal((await camera.stop()).length, 3);
});

test('stop during start still releases the camera', async () => {
  let open;
  const { env, camera, errors } = setup();
  const feed = await env.openCamera();
  env.openCamera = () => new Promise((resolve) => (open = resolve));
  const started = camera.start();
  assert.deepEqual(await camera.stop(), []);
  open(feed);
  assert.equal(await started, false);
  assert.equal(env.closed, 1);
  assert.deepEqual(errors, []);
});

test('a slow permission prompt is spoken', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const { camera, errors } = setup({ openCamera: () => new Promise(() => {}) });
  void camera.start();
  t.mock.timers.tick(8000);
  assert.equal(errors[0].spoken, 'Camera not ready. Check the phone screen.');
});

test('the stub follows the same interface without a phone', async () => {
  const stub = new StubCamera();
  const errors = [];
  stub.onError((e) => errors.push(e.code));
  assert.equal(await stub.grabDoorwayFrame(), null);
  assert.deepEqual(errors, ['not_started']);
  await stub.start();
  assert.ok((await stub.grabDoorwayFrame()).startsWith('/9j/'));
  assert.equal((await stub.getGps()).accuracyM, 8);
  assert.equal((await stub.stop()).length, 10);
});


test('start again retries a blocked camera, but never drops captured frames', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const { env, camera, errors } = setup();
  const working = env.openCamera;
  env.openCamera = async () => Promise.reject(new DOMException('no', 'NotAllowedError'));
  assert.equal(await camera.start(), false);
  env.openCamera = working;
  assert.equal(await camera.start(), true);

  env.openCamera = async () => Promise.reject(new DOMException('busy', 'NotReadableError'));
  env.feedState = 'ended';
  t.mock.timers.tick(GRAB_EVERY_MS);
  await flush();
  assert.equal(await camera.start(), false);
  assert.equal((await camera.stop()).length, 1);
  assert.deepEqual(
    errors.map((e) => e.code),
    ['camera_blocked', 'camera_failed'],
  );
});

// ---------------------------------------------------------------------------
// The location watch between doors (#461)
// ---------------------------------------------------------------------------

test('one location watch for the shift: positions between doors are held, never given out or reported', async (t) => {
  let clock = 1_000_000;
  const watches = [];
  const { env, camera, errors } = setup({ now: () => clock });
  const watch = env.geolocation.watchPosition;
  env.geolocation.watchPosition = (...args) => (watches.push(args), watch(...args));
  const logged = [];
  for (const method of ['log', 'info', 'warn', 'error', 'debug']) {
    t.mock.method(console, method, (...args) => logged.push(args));
  }

  await camera.start();
  env.gpsSuccess(fix(15));
  await camera.stop();

  // Idle: the watch still runs and the latest position is held in memory only.
  env.gpsSuccess({ coords: { latitude: 12.95, longitude: 77.55, accuracy: 8 } });
  assert.equal(camera.heldGps(30_000, 30), null, 'nothing leaves the module between doors');
  assert.deepEqual(errors, []);
  assert.deepEqual(logged, []);

  clock += 5_000;
  await camera.start();
  assert.equal(watches.length, 1, 'the same watch, not a cold start');
  assert.deepEqual(camera.heldGps(30_000, 30), { lat: 12.95, lng: 77.55, accuracyM: 8 });
  assert.equal(camera.heldGps(30_000, 5), null, 'not accurate enough');
  clock += 25_000;
  assert.equal(camera.heldGps(30_000, 30), null, '30 s old is stale');
  await camera.stop();
});

test('a position held between doors is not the next visit\'s own fix', async () => {
  const { env, camera } = setup();
  await camera.start();
  await camera.stop();
  env.gpsSuccess(fix(5));
  await camera.start();
  const pending = camera.getGps();
  env.gpsSuccess(fix(12));
  assert.equal((await pending).accuracyM, 12);
  await camera.stop();
});

test('denied location: the watch is dropped, nothing is held, and each visit asks and warns as before', async () => {
  const { env, camera, errors } = setup();
  await camera.start();
  env.gpsSuccess(fix(10));
  env.gpsFailure({ code: 1 });
  assert.equal(env.cleared, 1);
  assert.equal(camera.heldGps(30_000, 30), null);
  await camera.stop();

  await camera.start();
  env.gpsFailure({ code: 1 });
  assert.equal(await camera.getGps(), null);
  assert.equal(
    errors.filter((e) => e.code === 'location_blocked').length,
    2,
    'warned at each visit, as before',
  );
  await camera.stop();
});

test('the stub holds no position', async () => {
  const camera = new StubCamera();
  await camera.start();
  assert.equal(camera.heldGps(30_000, 30), null);
});
