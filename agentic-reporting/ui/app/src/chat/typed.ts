/* A question half typed in the chat, kept for this tab and this person: the way through the sign-in reloads the page. It never leaves the browser. */
const KEY = "cr.chat.typed";
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const tab = (): Store | null => { try { return sessionStorage; } catch { return null; } };
/** Nothing typed: nothing kept. */
export function keepTyped(who: string, text: string, open: boolean, at = tab()) { try { if (text.trim()) at?.setItem(KEY, JSON.stringify({ who, text, open })); else at?.removeItem(KEY); } catch { /* full or private: it lasts as long as the page */ } }
/** What this person had typed. Somebody else's is thrown away unread. */
export function typedBy(who: string, at = tab()): { text: string; open: boolean } | null {
  try { const d = JSON.parse(at?.getItem(KEY) ?? "null"); if (!d) return null; if (d.who !== who || typeof d.text !== "string") { at?.removeItem(KEY); return null; } return { text: d.text, open: d.open === true }; } catch { return null; }
}
export const dropTyped = (at = tab()) => { try { at?.removeItem(KEY); } catch { /* none there */ } };
