// Makes the desk's fixed sentences with the same voice that reads back. Run it again after a sentence or the voice changes:
//   DEEPGRAM_API_KEY from the environment, then: node speech/make.mjs [voice, such as flux-tobi-en]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { LANGUAGES, makeDeepgram } from "../lib/deepgram.mjs";
import { ASIDE } from "../lib/brief.mjs";
import { SAY } from "../lib/words.mjs";

const key = process.env.DEEPGRAM_API_KEY; delete process.env.DEEPGRAM_API_KEY; if (!key) throw new Error("DEEPGRAM_API_KEY is missing.");
const language = process.env.CALL_LANGUAGE ?? "en", voice = process.argv[2] ?? LANGUAGES[language].voices[0], dir = join(process.env.CALL_FIXED ?? join(import.meta.dirname, language), voice), dg = makeDeepgram({ key, language }), list = {}; let had = {}; try { had = JSON.parse(readFileSync(join(dir, "voices.json"), "utf8")); } catch { /* the first time */ } mkdirSync(dir, { recursive: true });
for (const [name, text] of Object.entries({ ...SAY, ...ASIDE })) {
  if (typeof text !== "string") continue; if (had[name]?.text === text && had[name].voice === voice && existsSync(join(dir, `${name}.s16`))) { list[name] = had[name]; continue; } const parts = []; for await (const b of dg.speak(text, { voice })) parts.push(b); const sound = Buffer.concat(parts);
  if (sound.length < 12_000) throw new Error(`Too little sound for "${name}".`); writeFileSync(join(dir, `${name}.s16`), sound); list[name] = { text, voice }; console.log(name, `${(sound.length / 32000).toFixed(1)} s`);
}
writeFileSync(join(dir, "voices.json"), `${JSON.stringify(list, null, 2)}\n`);
