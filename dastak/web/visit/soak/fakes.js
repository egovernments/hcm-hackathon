/* global window, setTimeout, clearTimeout, setInterval, clearInterval, MediaRecorder, OscillatorNode, Response, URL */
// Injected into the visit page by soak.mjs before any of its scripts run.
// Fakes the speech service, the server's routes, the evidence logger and an
// Android-like speechSynthesis. Nothing leaves the machine.
(() => {
  const soak = (window.__soak = {
    asked: 0, // utterances passed to speak()
    heard: [], // sentences that played to the end
    stalls: { drop: 0, hang: 0, focus: 0 },
    runs: [], // test-log uploads: said and unheard lines only
    socket: null,
    sounds: 0, // #445 sounds started (tick, saved, failed); the older tones are not counted
    soundsOverSpeech: 0, // of those, started while an utterance was current
  });
  const random = (() => {
    let seed = 214;
    return () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  })();

  // --- speechSynthesis as Chrome on Android misbehaves -----------------------
  // drop: an utterance is taken and never starts; speaking stays true until cancel().
  // hang: it starts and never ends until cancel().
  // focus: another audio stream (the test-log recorder) pauses speech until resume().
  const S = { queue: [], current: null, paused: false, timer: 0 };
  const fire = (u, name, extra = {}) => setTimeout(() => u[`on${name}`]?.({ ...extra, utterance: u }), 0);
  const pump = () => {
    if (S.paused || S.current || !S.queue.length) return;
    const u = (S.current = S.queue.shift());
    const roll = random();
    if (roll < 0.06) return void soak.stalls.drop++;
    fire(u, 'start');
    if (roll < 0.09) return void soak.stalls.hang++;
    S.timer = setTimeout(() => {
      soak.heard.push(u.text);
      S.current = null;
      fire(u, 'end');
      pump();
    }, 80 + u.text.length * 55);
  };
  const synth = {
    get speaking() {
      return !!S.current;
    },
    get pending() {
      return S.queue.length > 0;
    },
    get paused() {
      return S.paused;
    },
    speak(u) {
      soak.asked++;
      S.queue.push(u);
      pump();
    },
    cancel() {
      clearTimeout(S.timer);
      const dropped = [S.current, ...S.queue].filter(Boolean);
      S.current = null;
      S.queue = [];
      for (const u of dropped) fire(u, 'error', { error: 'interrupted' });
    },
    pause() {
      S.paused = true;
    },
    resume() {
      S.paused = false;
      pump();
    },
    getVoices: () => [],
    addEventListener() {},
    removeEventListener() {},
  };
  Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
  const start = MediaRecorder.prototype.start;
  MediaRecorder.prototype.start = function (...args) {
    soak.stalls.focus++;
    S.paused = true;
    return start.apply(this, args);
  };

  // --- #445: no sound may start while a line is being said --------------------
  // Told apart from the older tones by pitch (see web/voice/sounds.ts).
  const SOUND_HZ = new Set([1400, 523, 784, 196, 147]);
  const oscillatorStart = OscillatorNode.prototype.start;
  OscillatorNode.prototype.start = function (...args) {
    if (SOUND_HZ.has(this.frequency.value)) {
      soak.sounds++;
      if (S.current) soak.soundsOverSpeech++;
    }
    return oscillatorStart.apply(this, args);
  };

  // --- the speech service ----------------------------------------------------
  class FakeSocket {
    static OPEN = 1;
    readyState = 1;
    constructor() {
      soak.socket = this;
      setTimeout(() => this.receive({ message_type: 'session_started', session_id: 's', config: {} }), 50);
      this.keepalive = setInterval(() => this.receive({ message_type: 'partial_transcript', text: '' }), 1600);
    }
    receive(message) {
      this.onmessage?.({ data: JSON.stringify(message) });
    }
    send() {}
    close() {
      clearInterval(this.keepalive);
      this.readyState = 3;
    }
  }
  window.WebSocket = FakeSocket;
  /** Called by the driver: one segment, as the server commits it. */
  window.__hear = (text) => soak.socket?.receive({ message_type: 'committed_transcript', text });

  // --- the server and the evidence logger -----------------------------------
  let rounds = 0;
  const json = (body, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const result = (gaps) => ({
    household: { headName: 'Test Head', memberCount: 3 },
    individuals: [{ name: 'Test Head', isHead: true }],
    delivery: [],
    gaps: gaps.map((spoken) => ({ type: 'sop', blocking: true, priority: 1, spoken })),
    allClear: !gaps.length,
    summarySpoken: gaps.length ? 'Two things to check.' : 'All good. Say Dastak confirm.',
  });
  window.fetch = async (input, init = {}) => {
    const path = new URL(String(input), window.location.href).pathname;
    if (path === '/api/voice/config') {
      return json({ lang: 'en-IN', sounds: { enabled: true, processing: true, saved: true, failed: true } });
    }
    if (path === '/api/voice/token') return json({ token: 'soak', keyTerms: [] });
    if (path === '/api/duplicate/check') return json({ status: 'clear', spoken: 'Clear, go ahead.' });
    if (path === '/api/visit/analyse') {
      // Longer than 1 s, so the processing tick plays.
      await new Promise((resolve) => setTimeout(resolve, 2200));
      return json(result(rounds++ % 2 ? [] : ['Ask whether any child has fever.', 'Check the pack colour.']));
    }
    if (path === '/api/visit/confirm') return json({ dastakRecordSaved: true });
    if (path === '/api/evidence/config') return json({ url: '/soak-logger' });
    if (path === '/soak-logger') {
      const { details } = JSON.parse(init.body);
      soak.runs.push({ said: details?.said ?? [], unheard: details?.unheard ?? [] });
      return json({ ok: true, folder: 'soak' });
    }
    return json({ error: 'not faked' }, 404);
  };
})();
