/** What to say while the sharing service is still sending. It tries again by itself, so this is no failure, and nobody should send a second time.
 *  `wait`: its own sentence, such as "Still being sent." or "Waiting for data. ...". Null: it is over, one way or the other. */
export const going = (wait: string | null, sent = 0, of = 1) => (wait ? `${sent ? `Sent to ${sent} of ${of} so far. ` : ""}${wait} It is tried again by itself, so don't send it a second time. Look in the test inbox in a few minutes.` : null);
/** After the plan in the bar: when it goes out next. "Being sent now" is said only while the sharing service is really at it, never for a plan that is just switched on. */
export const upNext = (sends: { active: boolean; status?: string | null; next?: string | null }[], day: (d: string) => string) => {
  const on = sends.filter((s) => s.active); if (on.some((s) => s.status === "sending")) return " Being sent now.";
  const next = on.map((s) => s.next).filter((x): x is string => !!x).sort()[0]; return next ? ` Next: ${day(next)}.` : "";
};
/** A day for "Once, on a day" that can't be: typed by hand, a date field takes any. `last`: the last day the sharing service sends on, if it is known. */
export const badDay = (date: string | undefined, first: string | undefined, last: string | undefined, day: (d: string) => string) =>
  !date ? null : first && date < first ? `The first day you can choose is ${day(first)}.` : last && date > last ? `The last day you can choose is ${day(last)}. After that, this campaign's reports are no longer sent.` : null;
/** Did this step save something, or was the report there already, in this version? */
export const savedNow = (had: { id: string; version: number } | null, now: { id: string; version: number }) => had?.id !== now.id || had.version !== now.version;
