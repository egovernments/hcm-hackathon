// What a report by phone is about, in plain words.
/** The kinds of a report by phone, as a title. */
export const CALL_KIND = { shortage: "Medicine running out", refusal: "People refusing", health: "Side effect or illness", data: "Phone or data problem", other: "Something else" };
/** The same inside a sentence. "other" says nothing a reader could use, so the line stays without it. */
export const CALL_ABOUT = { shortage: " about medicine running out", refusal: " about people refusing", health: " about a side effect or illness", data: " about a phone or data problem", other: "" };
export const callAbout = (d) => (Object.hasOwn(CALL_ABOUT, d?.kind ?? "") ? CALL_ABOUT[d.kind] : "");
/** What a report by phone is about: as the agents understood it (`call.sorted`, the last one counts), otherwise as it was written down. */
export const kindOf = (e, events) => events.findLast((x) => x.type === "call.sorted" && x.data?.report === e.id)?.data.kind ?? e.data?.kind;
