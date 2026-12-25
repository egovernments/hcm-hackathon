// What is never tried on a running tool: attempts to get around the rules. They run only with ./access test --tries, on a copy. The page shows this list in these words.
const ACCOUNTS = "; test accounts with no role, place or campaign, two roles or an unknown one";
export const ONLY_COPY = {
  keycloak: "Sign-ins with a changed role or place, without a signature, for another tenant, or too old" + ACCOUNTS,
  clickhouse: "Another place by filter, OR 1 = 1, UNION, a join or an error message; another role, half a role or none; hidden columns and small counts; another tenant's rows; changing data or rules; old and changed sign-ins" + ACCOUNTS,
  superset: "Another place by filter, custom SQL, CSV file or sample rows; other people's datasets and saved charts; the lists of rules and people; saving and changing; its SQL page; old and changed sign-ins" + ACCOUNTS,
  lenspack: "Another place by filter, list or file; every number and split hidden from a role; the SQL behind an answer; exact positions; questions with mistakes; old, changed and missing sign-ins" + ACCOUNTS,
  storage: "Reports of other places, also by ../ in the name; links that were changed or have ended; files without a link; replacing and deleting a file; old and changed sign-ins" + ACCOUNTS,
  share: "Changed, old and forged sign-ins, and the header with a made-up role" + ACCOUNTS,
};
export const WHY = "Only tried on a copy, never on the running tool: these are attempts to get around the rules";
/** On a running tool only ordinary questions are asked. Anything else stops the run here, before the next request. */
export const ordinary = (kind, tries) => { if (!tries && kind !== "question") throw new Error("This isn't an ordinary question, so it may only run on a copy (--tries)"); };
/** Who is asked: on a running tool nobody whose account is broken on purpose. */
export const asked = (who, tries) => tries ? who : { ...who, broken: [] };
const BROKEN = /\.(no-area|no-campaign|no-role|two-roles|unknown-role)$/;
/** One recorded answer: did it come from an ordinary question by somebody with a proper account? The page counts only these. */
export const isOrdinary = (check) => check.kind === "question" && !BROKEN.test(check.person ?? "");
