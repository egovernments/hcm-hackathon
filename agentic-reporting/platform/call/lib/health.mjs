// Is a report about somebody's health? Then its words stay where they are: the desk says that there is such a report, not what it says, and the model doesn't get them.
// The words are judged by the check shared with the engine (lib/gate.mjs); here only the engine's own marks are added.
import { forModel, isIll } from "./gate.mjs";

/**
 * Only what the engine did counts. "urgent" beside a question to one of its agents says that the question goes first, and it asks that about every report.
 * What it proposed decides: the entries that follow from it repeat "health" without saying that it wasn't sure.
 */
const did = (events) => { const all = events.filter((e) => String(e.type).startsWith("action.") && (e.data?.health === true || e.data?.urgent)), first = all.filter((e) => e.type === "action.proposed"); return (first.length ? first : all).map((e) => e.data); };
/** The engine recognised something: a side effect, or a message it sent or held because of somebody's health. */
const marked = (events) => events.some((e) => e.type === "side_effect.reported") || did(events).some((d) => d.urgent !== "unclear");
/** It couldn't tell. That keeps somebody else's words back, but it's no reason to say that the report is about health. */
const unclear = (events) => did(events).some((d) => d.urgent === "unclear") || events.some((e) => e.type === "rule.skipped" && e.data?.why === "unclear");
export const aboutHealth = (events, text = "", places = [], check) => marked(events) || isIll(text, places, check?.healthOf);
/** May a report be passed on in its words? Only if the engine left no such mark and every part of it is clearly ordinary. own: to the person who made it; then the check alone decides where the engine couldn't tell. */
export const harmless = (events, text, places = [], check, own = false) => !marked(events) && (own || !unclear(events)) && forModel(text, places, check?.forModel);
