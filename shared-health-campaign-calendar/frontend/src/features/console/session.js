/**
 * The partner's sign-in for this browser tab: the calendar's own token (valid 12 hours), never Google's.
 * It lives in sessionStorage, so closing the tab signs out. A 401 from the service also signs out, and
 * the console shell sends the person back to the sign-in page.
 */
const KEY = "shcc-partner-token";
export const SIGNED_OUT = "shcc-signed-out";

export const getToken = () => {
  try {
    return window.sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
};

export const setToken = (token) => {
  try {
    window.sessionStorage.setItem(KEY, token);
  } catch {
    // Storage can be blocked; the person then signs in again on the next page.
  }
};

export const signOut = () => {
  try {
    window.sessionStorage.removeItem(KEY);
  } catch {
    // Nothing to remove.
  }
  window.dispatchEvent(new Event(SIGNED_OUT));
};

/** Calls fn(token). When the service says the sign-in is no longer valid (401), signs out. */
export const authed = async (fn) => {
  try {
    return await fn(getToken());
  } catch (error) {
    if (error?.status === 401) signOut();
    throw error;
  }
};
