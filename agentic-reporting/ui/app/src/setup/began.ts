/** Work brought over from the old app doesn't say which version it began from. No report has version 0, so the sharing service refuses it and the page asks. The first version can't have been passed. */
export const beganFrom = (began: number | undefined, now: { version: number; right?: string }) => began ?? (now.version === 1 || now.right === "view" ? now.version : 0);
