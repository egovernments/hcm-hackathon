// The stand-in for a voice line: words are typed, and the desk's sentences only appear on the screen. Also the way out when there is no microphone.
// Every line has the same form: open() -> { browser, say, hush, finish }. `on` gets joined, started, partial, final, nothing, lost.
export function makeStandIn({ perLetter = 45 } = {}) {
  return {
    kind: "stand-in",
    async open({ on }) {
      let stop = null; queueMicrotask(() => setTimeout(() => on.joined(), perLetter * 20));
      return {
        browser: { kind: "stand-in" },
        say: (text, asking) => new Promise((r) => { stop?.(); asking?.(); /* all of it is on the screen at once */ const t = setTimeout(r, Math.min(text.length * perLetter, 9000)); stop = () => { clearTimeout(t); r(); }; }),
        hush() { stop?.(); stop = null; },
        async finish() { return null; },
      };
    },
  };
}
