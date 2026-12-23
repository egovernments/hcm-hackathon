import { bestGuess } from './heard.js';

// Listening, done by the browser. The sound never comes to this service.
export const SPOKEN = [['en-IN', 'English'], ['hi-IN', 'हिन्दी'], ['fr-FR', 'Français'], ['pt-PT', 'Português'], ['sw-KE', 'Kiswahili'], ['ar-EG', 'العربية'], ['es-ES', 'Español']];
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
// How long to listen, in ms: for the first words, after the last ones, and in all.
export const LISTEN = { first: 15000, pause: 4000, most: 90000 };
// Chrome on Android repeats words when it listens on, so there it takes one sentence at a time.
const ONE_AT_A_TIME = /Android/i.test(window.navigator?.userAgent ?? '');
// Which message to show for each problem the browser names.
const PROBLEMS = { 'not-allowed': 'blocked', 'service-not-allowed': 'language', 'language-not-supported': 'language', network: 'network', 'no-speech': 'silent', 'audio-capture': 'none' };

export function createVoice() {
  let ear = null;
  let words = [];
  let noWords = false;
  const onDevice = new Map();

  // One question. A browser alone stops at the first short pause, so listening goes on here until the person has been
  // quiet for LISTEN.pause; when the browser stops sooner, it is started again and the words are joined.
  function hear(lang, { onHeard, onEnd }) {
    const turn = { stop() { ending = true; mine.stop(); }, abort() { clear(); mine.abort(); } };
    let mine;
    let said = ''; // from the times the browser stopped by itself
    let heard = '';
    let ending = false;
    let nothing = false; // the time for the first words ran out
    let quiet = setTimeout(() => { nothing = true; turn.stop(); }, LISTEN.first);
    const most = setTimeout(turn.stop, LISTEN.most);
    const clear = () => { clearTimeout(quiet); clearTimeout(most); };
    const all = () => [said, heard.trim()].filter(Boolean).join(' ');
    const finish = (named) => {
      const problem = named || (nothing && !all() ? 'no-speech' : '');
      clear();
      ear = null;
      const text = all();
      const silent = problem === 'no-speech' && text;
      onEnd(problem && !silent ? '' : text, problem && !silent && problem !== 'aborted' ? PROBLEMS[problem] ?? 'other' : '');
    };
    const start = () => {
      let problem = '';
      const from = Date.now();
      mine = new Recognition();
      mine.lang = lang;
      mine.interimResults = true;
      mine.maxAlternatives = 5;
      mine.continuous = !ONE_AT_A_TIME;
      if (onDevice.get(lang)) mine.processLocally = true;
      // The names of real districts and campaigns, as those are what listening gets wrong most.
      if (words.length && !noWords && 'phrases' in mine && window.SpeechRecognitionPhrase) {
        try { mine.phrases = words.map((w) => new window.SpeechRecognitionPhrase(w, 3)); } catch { noWords = true; }
      }
      mine.onresult = (e) => {
        heard = [...e.results].map((r) => (r.isFinal ? bestGuess([...r].map((g) => g.transcript), words) : r[0].transcript)).join('');
        if (!ending) { clearTimeout(quiet); quiet = setTimeout(turn.stop, LISTEN.pause); }
        onHeard(all());
      };
      mine.onerror = (e) => { problem = e.error; };
      mine.onend = () => {
        if (ear !== turn) return;
        if (problem === 'phrases-not-supported' && !noWords) { noWords = true; start(); return; }
        // Stopped by the browser, not by us: go on. One that stops at once would only do so again.
        const tooSoon = !heard && Date.now() - from < 300;
        said = all();
        heard = '';
        if (!ending && !tooSoon && (!problem || problem === 'no-speech')) {
          try { start(); return; } catch { /* the browser will not go on: use what was heard */ }
        }
        finish(problem);
      };
      mine.start();
    };
    ear = turn;
    try { start(); } catch (e) { clear(); throw e; }
  }
  return {
    can: Boolean(Recognition),
    get listening() { return Boolean(ear); },
    expect(list) { words = list; },
    // A browser that can do it on the device keeps the sound there. Asked only once the microphone is used:
    // Chromium run by a test tool crashes the whole page on this question, so there it is never asked.
    async prepare(lang) {
      if (navigator.webdriver || onDevice.has(lang) || typeof Recognition?.available !== 'function') return;
      onDevice.set(lang, false);
      try { onDevice.set(lang, (await Recognition.available({ langs: [lang], processLocally: true })) === 'available'); } catch { /* older browser */ }
    },
    private: (lang) => onDevice.get(lang) === true,
    listen: hear,
    done: () => ear?.stop(),
    drop() { const e = ear; ear = null; e?.abort(); },
  };
}
