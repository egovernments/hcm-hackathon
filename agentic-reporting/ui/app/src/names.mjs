// "Population coverage" counts visits, not people treated. Until the catalogue has the new name, every screen says what it is.
/** @param {string | undefined} t */
export const named = (t) => String(t ?? "").replace(/\b([Pp])opulation coverage\b(?=( by )?)/g, (_m, p, by) => (p === "P" ? "Visited" : "visited") + ", share of target" + (by ? "," : ""));
