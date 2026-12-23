/**
 * Which places this browser has followed, so a campaign's Follow can read "Following" (as in the prototype).
 * Only the place's name is kept, never the email address. The calendar service sends the emails; stopping them
 * takes the Unsubscribe link in any of them, because the service only accepts a link it signed.
 */
const KEY = "shcc-following";

const read = () => {
  try {
    const list = JSON.parse(window.localStorage.getItem(KEY));
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
};

export const isFollowing = (place) => Boolean(place) && read().includes(place);

export const rememberFollowing = (place, on) => {
  if (!place) return;
  const rest = read().filter((p) => p !== place);
  try {
    window.localStorage.setItem(KEY, JSON.stringify(on ? [...rest, place] : rest));
  } catch {
    // Storage can be blocked; Follow then simply shows again next time.
  }
};
