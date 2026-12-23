/**
 * What the partner chose at first sign-in that the calendar service does not keep: the name to call them by,
 * their language and the country they are in (a master-data Countries code).
 * Kept in this browser only (localStorage), per partner id, and never sent anywhere. The service keeps the
 * rest (organisation, organisationType, logo: /v1/auth/me).
 */
import { useEffect, useState } from "react";

const PREFIX = "shcc-profile-";
export const PROFILE_CHANGED = "shcc-profile-changed";
const EMPTY = Object.freeze({ name: "", language: "en", country: "" });

const keyOf = (userId) => `${PREFIX}${userId}`;

/** { name, language, country } for one partner; the empty profile when nothing is kept or storage is blocked. */
export const loadProfile = (userId) => {
  if (!userId) return EMPTY;
  try {
    const raw = window.localStorage.getItem(keyOf(userId));
    if (!raw) return EMPTY;
    const kept = { ...EMPTY, ...JSON.parse(raw) };
    delete kept.logo; // an earlier version kept the logo here; the next save drops it
    return kept;
  } catch {
    return EMPTY;
  }
};

/** Merges patch into the partner's kept profile and tells open pages. False when it could not be kept (storage full or blocked). */
export const saveProfile = (userId, patch) => {
  if (!userId) return false;
  const next = { ...loadProfile(userId), ...patch };
  let ok = true;
  try {
    window.localStorage.setItem(keyOf(userId), JSON.stringify(next));
  } catch {
    ok = false; // the page still works for this visit
  }
  window.dispatchEvent(new CustomEvent(PROFILE_CHANGED, { detail: { userId, profile: next } }));
  return ok;
};

/** The partner's kept profile, kept up to date when another page changes it. */
export const useLocalProfile = (userId) => {
  const [profile, setProfile] = useState(() => loadProfile(userId));
  useEffect(() => {
    setProfile(loadProfile(userId));
    const on = (e) => {
      if (!e.detail || e.detail.userId === userId) setProfile(loadProfile(userId));
    };
    window.addEventListener(PROFILE_CHANGED, on);
    return () => window.removeEventListener(PROFILE_CHANGED, on);
  }, [userId]);
  return profile;
};

/** True when the partner has not finished first sign-in: the service has no organisation for them yet. */
export const needsSetup = (me) => Boolean(me) && !String(me.organisation || "").trim();

/** The name to greet the partner by: the one they chose, else the one from Google. */
export const displayName = (me, profile) => String(profile?.name || me?.name || "").trim();
