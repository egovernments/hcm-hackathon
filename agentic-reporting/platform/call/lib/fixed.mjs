// The desk's fixed sentences, made once by speech/make.mjs. A file counts only for exactly the words it was made from, so old sound never says something else.
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** Made voices begin with a quarter of a second of silence, which the caller would hear as waiting. -> bytes of quiet at the start, less `keep` ms */
export function quietStart(b, keep = 40) { let i = 0; while (i + 1 < b.length && Math.abs(b.readInt16LE(i)) < 300) i += 2; return Math.max(0, i - keep * 32); }
/** voice: only files made with this voice count, too. */
export function loadFixed(dir, { voice = null, log = () => {} } = {}) {
  const out = new Map(); let list = {}; try { list = JSON.parse(readFileSync(join(dir, "voices.json"), "utf8")); } catch (e) { log("no_fixed_voices", { code: e.code }); }
  for (const [name, { text, voice: by }] of Object.entries(list)) if (!voice || by === voice) try { { const b = readFileSync(join(dir, `${name}.s16`)); out.set(text, b.subarray(quietStart(b))); }; } catch (e) { log("fixed_voice_missing", { name, code: e.code }); }
  return out;
}
