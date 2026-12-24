// A figure for the caller, asked of the AI chat (not in this copy) with the caller's own sign-in. The chat judges rights, looks up and checks each sentence;
// here it is only decided which of its sentences may be read aloud. There is no "Not checked" mark on a phone, so a sentence that would carry one isn't said.
const SAY = {
  NOT_SIGNED_IN: "You are no longer signed in, so I can't look that up.",
  OUTSIDE: "I can't look at that area for you.",
  NOT_FOR_YOU: "I can't give that figure for your sign-in.",
  NO_FIGURE: "I have no checked figure for that. You can look it up in Campaign reports.",
  SMALL: "That figure is too small to be read out. That doesn't mean there are none.",
  UNCLEAR: "Please ask me that again, with the place and the figure you want.",
  BUSY: "I can't look up another figure just now. Please try again in a moment.",
  DOWN: "I can't look up figures just now.",
};
const LEVELS = ["state", "lga", "ward", "facility"], KINDS = ["state", "district", "ward", "health facility"], MONTH = /\b(?:January|February|March|April|May|June|July|August|September|October|November|December)\b/;
const no = (code) => ({ ok: false, code, say: SAY[code] });
const refused = (status, code) => no(code === "SIGN_IN" || status === 401 ? "NOT_SIGNED_IN" : ["NOT_FOR_YOU", "NO_ACCESS"].includes(code) || status === 403 ? "NOT_FOR_YOU" : status === 429 || code === "BUSY" ? "BUSY" : "DOWN");
/** The chat put the numbers in itself and its check agreed, or put them right. */
const checked = (c) => ["agrees", "corrected"].includes(c?.result) || c?.figuresRight === true;
const small = (figures) => figures.some((f) => /^[1-9]$/.test(f.shown) && f.things !== true); // a count of so few people could point at somebody; boxes and doses can't
const sentences = (t) => t.replace(/^\s*- /gm, "").split(/(?<=[^\d\s][.!?])\s+(?=\p{Lu})|(?<=\d[.!?])\s+(?=\p{Lu})|\n+/u).map((x) => x.trim()).filter(Boolean);

/** What of a finished answer may be said. Exported for the tests. */
export function spoken(events) {
  const texts = events.filter((e) => e.type === "text"), end = events.find((e) => e.type === "done"), error = events.find((e) => e.type === "error");
  if (texts.some((e) => e.id === "outside")) return no("OUTSIDE");
  if (texts.some((e) => /\bNot shown to partners\b/.test(e.text))) return no("NOT_FOR_YOU");
  if (error || !end) return refused(0, error?.code);
  if (events.some((e) => e.type === "choices")) return no("UNCLEAR");
  const good = texts.filter((e) => checked(e.check) && e.check.figures?.length && !small(e.check.figures));
  if (!good.length) return no(texts.some((e) => checked(e.check) && small(e.check.figures ?? [])) ? "SMALL" : "NO_FIGURE");
  const about = new Set(good.flatMap((e) => e.check.figures.map((f) => f.answer))), asOf = events.find((e) => e.type === "answer" && about.has(e.id) && e.how?.dates)?.how.dates ?? null;
  const all = good.flatMap((e) => sentences(e.text).map((text) => ({ text, figures: e.check.figures })));
  // The days belong in what is said: the chat's own words for them, when its sentence names none.
  const kept = all.slice(0, 2), dated = kept.some((x) => MONTH.test(x.text));
  const said = dated || !asOf ? kept.map((x) => x.text) : [kept[0].text, `That is for ${asOf}.`];
  return { ok: true, text: said.join(" "), numbers: [...new Set(kept.slice(0, said.length).flatMap((x) => x.figures.map((f) => f.shown)).filter((n) => said.join(" ").includes(n)))], asOf };
}

/**
 * headers(proof) gives the caller's own sign-in, or null when it has ended. Nothing is asked without one.
 * tool(): how the desk's model asks for one figure, made by the chat for this person; null when there is none. For one call only.
 * ask({ look }): what the model filled in, passed on as it is and checked by the chat, which asks no model again.
 * ask({ question }): anything one figure can't answer. The chat's own model takes that, which is slower.
 */
export function makeFigures({ url, headers, wait = 20_000 }) {
  const send = (who, signal, more) => fetch(`${url}/assistant/chat`, { redirect: "error", signal: AbortSignal.any([AbortSignal.timeout(wait), ...(signal ? [signal] : [])]), ...more, headers: { ...who, ...(more ? { "content-type": "application/json" } : {}) } });
  return {
    async tool({ proof, signal }) {
      try {
        const who = proof ? await headers(proof) : null; if (!who) return null;
        const r = await send(who, signal); if (!r.ok) return null;
        const { name, description, input_schema } = await r.json();
        return name && description && input_schema ? { name, description, input_schema } : null;
      } catch { return null; }
    },
    async ask({ look, question, place, proof, signal }) {
      try {
        const who = proof ? await headers(proof) : null; if (!who) return no("NOT_SIGNED_IN");
        const at = String(place ?? "").split("/").filter(Boolean).slice(0, LEVELS.length), words = String(question || look?.question || "").slice(0, 2000);
        if (!words && !look?.figure) return no("UNCLEAR");
        const filters = at.map((value, i) => ({ dimension: LEVELS[i], op: "eq", value }));
        // No place named: the one the caller reports from.
        const filled = look && !look.place && at.length ? { ...look, place: at.at(-1), kind_of_place: KINDS[at.length - 1] } : look;
        const context = { screen: "call", surface: "call", language: "en" };
        const r = await send(who, signal, { method: "POST", body: JSON.stringify(words ? { message: words, context: { ...context, ...(filters.length ? { scope: { from: null, to: null, filters } } : {}) } } : { look: filled, context }) });
        if (!r.ok) return r.status === 422 ? no("UNCLEAR") : refused(r.status, (await r.json().catch(() => null))?.error?.code);
        return spoken((await r.text()).split("\n").filter(Boolean).map((l) => JSON.parse(l)));
      } catch { return no("DOWN"); } // too slow, stopped or unreachable; never why, and never a figure
    },
  };
}
