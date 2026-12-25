// The chat numbers each question it answers and sends the number with its look-ups (x-turn). It goes along to the data server, which notes it on the
// statements in ClickHouse's own log. It decides nothing: rights, answers and what is kept are the same with it and without it.
const FORM = /^t_[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
/** The header to pass on: the number in its one form, "t_" and a UUID in lower case, or nothing at all. */
export const turnHeader = (headers) => { const x = headers?.["x-turn"]; return typeof x === "string" && x.length === 38 && FORM.test(x) ? { "x-turn": x } : {}; };
