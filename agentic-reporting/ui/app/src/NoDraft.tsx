// A draft from Superset that can't be opened: said on the page and it stays there, because a short message leaves people on a list with no idea what happened.
import { signedIn } from "./access.ts";
export type Lost = { id: string; code: string; text: string; goTo?: string };
const AGAIN = "Go back to Superset and press “Make a report” again.";
export function NoDraft({ lost, who, onAgain, onList }: { lost: Lost; who: string; onAgain: () => void; onList: () => void }) {
  const signIn = lost.code === "sign_in_again", down = lost.code === "down", other = ["not_yours", "not_allowed", "sign_in"].includes(lost.code);
  return <div className="boot" role="alert">
    <h1>{signIn ? "Sign in again to open this draft" : down ? "The draft can't be opened just now" : "This draft can't be opened here"}</h1>
    <p>{signIn || down || other ? lost.text : AGAIN}</p>
    {!signedIn.value && <p>You aren't signed in here. Until you are, this app shows the pages of a made-up person: {who}.</p>}
    <div className="row-btns">{signIn && lost.goTo ? <a className="btn primary" href={lost.goTo}>Sign in again</a> : (signIn || down) && <button className="btn primary" onClick={onAgain}>Try again</button>}
      <button className="btn" onClick={onList}>Show the list of reports</button></div>
  </div>;
}
