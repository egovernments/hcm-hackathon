/**
 * The table for "Is that right?": what counts as a yes, what doesn't, and what must not be lost. Two rules:
 * 1. What the caller adds is never lost: it stands in the report, or the desk asks again.
 * 2. A yes counts only if it can't be the desk's own words; when in doubt, the desk asks again.
 * Every change to the words of yes and no has to pass all of it (test/answers.test.mjs). A new mistake becomes a new line here.
 */
export const YES = [
  "yes", "yeah", "yep", "yes please", "yes, that's right", "that's right", "yes, that's correct", "correct", "yes, let's do it", "let's do it",
  "yes, do it", "yes, go ahead", "go ahead", "okay", "ok, yes", "sure", "yes, sure", "yes, ask them", "yes, ask the warehouse", "yes, please send it",
  "yes, thank you", "yes yes", "yes, for Belozu", "Yes.", "Yes", "Yeah.", "Yep.", "Yes, please.", "Yes please do.", "Yes, that's right.",
  "yes that's right", "Yes, that is right.", "That's right, yes.", "Yes, let's do it.", "yes let's do it", "Yeah, let's do that.", "Yes, do it.",
  "Yes, do that.", "Yes, please do it.", "Yes, please do that now.", "Yes, go ahead.", "Yes, please go ahead.", "Go ahead, yes.", "Yes, of course.",
  "Of course, yes.", "Yes, sure.", "Sure, yes.", "Yes, okay.", "Okay, yes.", "OK yes", "Yes, all right.", "Yes, fine.", "Yes, that's fine.",
  "Yes, I agree.", "Yes, correct.", "Yes, that's correct.", "Yes, exactly.", "Yes, absolutely.", "Yes, definitely.", "Oh yes.", "Oh yes, please.",
  "Um, yes.", "Uh, yes please.", "Well, yes.", "Yes, thank you.", "Yes, thanks.", "Yes, thank you very much.", "Yes yes, very fine, thank you.",
  "Yes, that's good.", "Yes, good.", "Yes, for Belozu.", "Yes, ask the warehouse.", "Yes, please ask the warehouse.", "Yes, ask them.",
  "Yes, please ask them.", "Yes, ask them now.", "Yes, send it.",
  "Yes, you can ask them.", "Yes, you can do that.", "Yes, you may.", "Right.", "Yes, that right",
  "Okay, right.", "right, thank you", "ok that's right", "That's right, thank you",
];
/** Said back, misheard or in doubt: never a confirmed report. */
export const NOT_YES = [
  "that right? i say yes", "that right i say yes", "Is that right", "Is that right?", "that right", "i right", "Please say yes", "I say yes or no",
  "right please say yes i", "yes or no", "i Is that right Please say yes", "Is that right? Please say yes or no.", "No.", "No, that's wrong.",
  "That's not right.", "I can't say yes yet.", "Should I say yes?", "What happens if I say yes?", "Yes, but wait.", "Yes?", "Maybe.",
];
/** Additions with pieces of the desk's question in them; the words must be in the report that is passed on. */
export const ADDED = [
  "Yes, please ask the warehouse for more medicine for Belozu.", "Yes, please send more medicine to Belozu.",
  "There is little or no medicine left in the other village.", "We have one or no tablets.", "Two or no more children came.",
  "The guard was there, please say that to the officer.", "Is that the last box? No, there are two.", "They say no to the tablets.",
  "Mothers say yes but fathers refuse.", "yes, and there is little or no water", "Please say it to the doctor, that right arm is hurt.",
  "The bridge is broken, that is right by the river.",
];
/** The desk's own sentence in pieces of up to nine words, as the microphone may pick it up: as it is, and with one small word added or swapped. */
export function pieces(sentence, small = ["i", "my", "me", "we", "our", "us"]) {
  const w = sentence.replace(/[^\p{L}' ]/gu, " ").split(/\s+/).filter(Boolean), all = new Set();
  for (let a = 0; a < w.length; a++) for (let b = a + 1; b <= Math.min(w.length, a + 9); b++) {
    const p = w.slice(a, b); all.add(p.join(" "));
    for (const x of small) for (let i = 0; i <= p.length; i++) { all.add([...p.slice(0, i), x, ...p.slice(i)].join(" ")); if (i < p.length) all.add([...p.slice(0, i), x, ...p.slice(i + 1)].join(" ")); }
  }
  for (const t of [...all]) if (/\bright\b/.test(t)) all.add(t.replace(/\bright\b/, "right?"));
  return [...all];
}
