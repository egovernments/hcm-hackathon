// When does a "yes" count? One rule for every sentence the desk says: only once its question has begun, and only if exactly what is being decided has been read out to its end.
// Whatever stands before that (a warning, "I can't answer questions right now", a greeting, anything new) can't collect a yes. What counts is the moment the person began to speak.
// test/yes.test.mjs plays every sentence of the desk and puts a yes into it; a sentence it doesn't know fails the build.

/** subject(): what is being decided now -> { key, text }, or null. text: how it is read out, at the end of a sentence of the desk. */
export function yesEar(subject) {
  let asking = false, read = null, began = null;
  const now = () => { const s = subject(); return asking && s !== null && read === s.key; };
  return {
    /** The desk begins a sentence. -> to be called when the question at its end begins, or when all of it was said. asks: the sentence is itself the question. */
    says(text, asks = false) { const s = subject(), reads = s && text.endsWith(s.text) ? s.key : null; asking = false; if (reads !== null) read = null; const open = () => { asking = true; if (reads !== null) read = reads; }; if (asks) open(); return open; },
    /** Somebody begins to speak: what they say answers what they have heard by now. */
    begins() { began ??= now(); },
    /** Their words are complete, or typed. -> may a yes in them count? */
    ends() { const b = began ?? now(); began = null; return b; },
    /** The same, without ending it: they are hanging up. */
    get counts() { return began ?? now(); },
  };
}
