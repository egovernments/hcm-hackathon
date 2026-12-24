// The barrier before the model (CONTRACT.md 12.66): what somebody wrote goes there only if the shared check calls every part of it ordinary.
// "health": a clear sign, "doubtful": not known as ordinary. The gate has a sentence of its own for each.
// The check is services/share/health.mjs, the same file the call page uses. Without it nothing that somebody wrote goes to a model, and neither without the list of names (67).
import { namesReady, withoutNames } from "../../../services/share/names.mjs";
import { freeText } from "../core/api.mjs";
import { AgentProblem } from "./problem.mjs";

let healthOf = null;
try { ({ healthOf } = await import("../../../services/share/health.mjs")); } catch (e) { console.error(`agents: the shared health check can't be loaded, so no report goes to a model. ${e.code ?? e.name}`); }
if (typeof healthOf !== "function") healthOf = null;

/** A report that is about somebody's health whatever it says. */
export const healthByKind = (event) => event.type === "side_effect.reported";
const calledHealth = (event) => event.source === "capture" && event.data?.kind === "health";
/** Events of one story: is it about somebody's health, by a side effect, a word of the gate's list or a clear sign that kept an earlier text back? Then nothing written in it goes to a model, "He is still there" neither. */
export const healthStory = (events) => events.some((e) => healthByKind(e) || (e.type === "rule.matched" && e.data.alert === true && e.data.health === true) || (e.type === "agent.failed" && e.data.sign === "health"));
const OURS = new Set(["core", "gate", "agents"]);

const cleared = new WeakSet();
/** Has mayGo let this input through? think.mjs asks before every call, so a new way to the model that forgets the barrier sends nothing. */
export const wasCleared = (input) => cleared.has(input);
/** Marks an input as let through. Only for mayGo and for tests of what comes after it. */
export function letThrough(input) { cleared.add(input); return input; }

/** Throws "kept_from_model" (with `sign`: "health" or "doubtful") if the event's words may not go to a model. `input.outside`: what the prompt would hold of them. `places`: names that may stand in it. `story`: the events before and beside it. The whole text is checked, also the part the prompt cuts off. */
export function mayGo(event, input, places = [], check = healthOf, story = []) {
  if (!input.outside) return letThrough(input);
  const words = OURS.has(event.source) ? JSON.stringify(event.data) : freeText(event); // null: only numbers and codes
  if (words === null && !calledHealth(event)) return letThrough(input);
  const names = [...new Set([event.place, ...places].filter((p) => typeof p === "string").flatMap((p) => p.split("/")))];
  let sign = "doubtful"; try { sign = calledHealth(event) ? "health" : check?.(withoutNames(words, { places: names }), { places: names }); } catch { /* a fault is a doubt */ }
  // An answer in a story about somebody's health isn't a new sign by itself, or every answer would send the next person a health message and the story could never be closed.
  if (sign !== "health" && healthStory(story)) sign = event.type === "reply.received" ? "doubtful" : "health";
  if (sign === "ordinary" && namesReady()) return letThrough(input);
  if (sign === "ordinary") throw Object.assign(new AgentProblem("kept_from_model", "The list of people's names can't be read, so no AI model gets what somebody wrote."), { sign: "doubtful" });
  throw Object.assign(new AgentProblem("kept_from_model", sign === "health" ? "Its words may be about somebody's health, so no AI model gets them." : "It isn't clear that its words are about everyday matters only, so no AI model gets them."), { sign: sign === "health" ? "health" : "doubtful" });
}
