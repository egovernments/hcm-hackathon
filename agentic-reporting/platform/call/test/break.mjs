// Loaded in front of the server in fault.test.mjs: breaks something in the middle of a call, where nobody waits for it. Nothing of this is in the desk itself.
const real = String.prototype.replace, how = (text) => (text.includes("zebra-final") ? /\bfinal\b/ : text.includes("zebra-end") ? /^(?!.*\b(?:final|partial|early)\b)/s : null);
// oxlint-disable-next-line no-extend-native -- the fault is built in on purpose, only while this test runs
String.prototype.replace = function (...a) { const at = how(this); if (at && at.test(String(new Error().stack).split("\n").slice(2).join("\n"))) throw new TypeError(`broken on purpose: ${this}`); return real.apply(this, a); };
const later = globalThis.setTimeout; if (process.env.BREAK_OUTSIDE) later(() => { throw new Error("outside of every call"); }, Number(process.env.BREAK_OUTSIDE));
