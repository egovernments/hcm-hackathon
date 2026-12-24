/** @jsxImportSource preact */
/* A saved report opened with changes that were never saved: the page says so, and one press leads back to what is saved. */

/** "19:40" today, "23 December, 19:40" on another day, in the person's own time. */
export function since(at: string, now = new Date()) {
  const t = new Date(at), day = (x: Date) => x.toDateString(), clock = t.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return day(t) === day(now) ? clock : `${t.toLocaleDateString("en-GB", { day: "numeric", month: "long" })}, ${clock}`;
}
export const Unsaved = ({ at, shared, back }: { at: string | null; /** Changes to a report somebody else shared. */ shared?: boolean; back?: () => void }) => <div class="dg-alert su-unsaved" role="status"><strong>Unsaved changes{at && ` from ${since(at)}`}</strong>
  <p>You see your changes, not the {shared ? "report that was shared with you" : "saved report"}. Saving or sending uses them.{shared && " They also stay under Reports."} {back && <button class="dg-link" onClick={back}>{shared ? "Back to the Shared Report" : "Back to the Saved Version"}</button>}</p></div>;
