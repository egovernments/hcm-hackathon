/**
 * The campaign someone has started to add, kept in this browser tab while they sign in at Google and answer the
 * sign-up questions, so they come back to where they were: { d: the draft, step }. sessionStorage: it goes when the
 * tab closes, and it is removed once the campaign is on the calendar.
 */
import { STEPS, checkStep, emptyDraft, todayIso } from "./addCampaign";

const KEY = "shcc-add-draft";
/** The questions asked before signing in: when, what and how long. */
export const BEFORE_SIGN_IN = STEPS.indexOf("more");

/** What was kept, on the first screen that still needs an answer; null when nothing was. */
export const loadDraft = () => {
  try {
    const kept = JSON.parse(window.sessionStorage.getItem(KEY));
    if (!kept?.d?.start) return null;
    const d = { ...emptyDraft(), ...kept.d };
    const open = STEPS.findIndex((s, i) => i < BEFORE_SIGN_IN && Object.keys(checkStep(s, d, todayIso())).length > 0);
    return { d, step: open < 0 ? BEFORE_SIGN_IN : open };
  } catch {
    return null;
  }
};

export const saveDraft = (d) => {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify({ d }));
  } catch {
    // Storage can be blocked; the questions are then asked again after signing in.
  }
};

export const clearDraft = () => {
  try {
    window.sessionStorage.removeItem(KEY);
  } catch {
    // Nothing to remove.
  }
};
