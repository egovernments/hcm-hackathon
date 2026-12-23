import { bestGuess } from './heard.js';

// Listening, done by the browser. The sound never comes to this service.
export const SPOKEN = [['en-IN', 'English'], ['hi-IN', 'हिन्दी'], ['fr-FR', 'Français'], ['pt-PT', 'Português'], ['sw-KE', 'Kiswahili'], ['ar-EG', 'العربية'], ['es-ES', 'Español']];
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
// Which message to show for each problem the browser names.
const PROBLEMS = { 'not-allowed': 'blocked', 'service-not-allowed': 'language', 'language-not-supported': 'language', network: 'network', 'no-speech': 'silent', 'audio-capture': 'none' };

export function createVoice() {
  let ear = null;
  let words = [];
  let noWords = false;
  const onDevice = new Map();

  function hear(lang, { onHeard, onEnd }) {
    const mine = new Recognition();
    ear = mine;
    mine.lang = lang;
    mine.interimResults = true;
    mine.maxAlternatives = 5;
    if (onDevice.get(lang)) mine.processLocally = true;
    // The names of real districts and campaigns, as those are what listening gets wrong most.
    if (words.length && !noWords && 'phrases' in mine && window.SpeechRecognitionPhrase) {
      try { mine.phrases = words.map((w) => new window.SpeechRecognitionPhrase(w, 3)); } catch { noWords = true; }
    }
    let heard = '';
    let problem = '';
    mine.onresult = (e) => { heard = [...e.results].map((r) => (r.isFinal ? bestGuess([...r].map((g) => g.transcript), words) : r[0].transcript)).join(''); onHeard(heard); };
    mine.onerror = (e) => { problem = e.error; };
    mine.onend = () => {
      if (ear !== mine) return;
      ear = null;
      if (problem === 'phrases-not-supported' && !noWords) { noWords = true; hear(lang, { onHeard, onEnd }); return; }
      onEnd(problem || !heard.trim() ? '' : heard.trim(), problem && problem !== 'aborted' ? PROBLEMS[problem] ?? 'other' : '');
    };
    mine.start();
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
