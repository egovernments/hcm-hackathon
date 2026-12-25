// When the real model gives no answer to a sentence the prepared answers surely know, they step in, and the story says so.
// For every other message nothing is prepared: then a person hears that nobody could check it. A wrong answer would be worse than none.
import { freeText } from "../core/api.mjs";

/** Whole messages, not parts of them. Each one is tried with the prepared answers in the tests. */
export const KNOWN = ["SPAQ is finished here"];
const plain = (text) => text.toLowerCase().replace(/[.!\s]+/gu, " ").trim(), known = new Set(KNOWN.map(plain));
/** So long the real model has for such a sentence, further tries included, in milliseconds. The gate gives up on a question about health after 7 seconds. */
export const PATIENCE = { judge: 5_500, handle: 12_000 };
const NOT_REACHED = "The AI model could not be reached";
const WHY = { slow: "The AI model took too long", budget: "Today's budget for the AI model is used up", no_record: "The AI model can't be used at the moment", unavailable: NOT_REACHED, busy: NOT_REACHED, key: NOT_REACHED, refused_call: NOT_REACHED,
  refused: "The AI model declined to answer", nonsense: "The AI model gave no usable answer", rejected: "The AI model's answer didn't pass the checks" };

export function makeStandBy(provider) {
  return {
    knows: (event) => known.has(plain(freeText(event) ?? "")),
    /** -> { value, why }, or null when nothing is prepared. Not when the engine is stopped or no sentence fits: that is no fault of the model. */
    async instead(code, { purpose, event, input, accept }) {
      if (!Object.hasOwn(WHY, code) || !this.knows(event)) return null;
      const { json } = await provider.ask({ purpose, input }), { value } = accept(json);
      return value === undefined ? null : { value, why: `${WHY[code]}, so a prepared answer stands in.` };
    },
  };
}
