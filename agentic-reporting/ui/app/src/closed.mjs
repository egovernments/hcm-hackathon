/* A filter whose value this reader may not know. The sharing service sends { dimension, op, closed: true } without a value or a name, and
   puts the value back on saving. So it goes back as it came, is said in words, and is never asked: without its value the answer would be
   about more than the report. Plain JavaScript: the editor, the reading page, the setup and the tests use the same rule. */
export const isClosed = (f) => f?.closed === true;
export const hasClosed = (l) => (l ?? []).some(isClosed);
/** After the name of the detail: "community is limited to a choice not open to you". */
export const CLOSED = "is limited to a choice not open to you";
/** One sentence for a whole report, or "". `name` gives a detail's name. */
export const closedSays = (l, name) => { const d = [...new Set((l ?? []).filter(isClosed).map((f) => name(f.dimension)))]; return d.length ? `This report is limited by ${d.join(" and ")} to a choice not open to you, so its own figures aren't shown.` : ""; };
/** The answer to a question that still holds such a filter. */
export const closedAnswer = () => ({ ok: false, kind: "refused", code: "CLOSED", error: "This is limited to a choice not open to you." });
