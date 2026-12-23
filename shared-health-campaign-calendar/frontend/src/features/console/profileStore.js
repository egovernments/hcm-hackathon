/**
 * What the partner chose at first sign-in: the name to call them by, their language, the country they are in (a
 * master-data Countries code) and their organisation's logo. Kept in this browser (localStorage), per partner id.
 * The service keeps the organisation, its type and its logo (/v1/auth/me); the logo here is shown only until the
 * service has it.
 */
import { useEffect, useState } from "react";
import { pictureUrl } from "../../services/pictureUrl";

const PREFIX = "shcc-profile-";
export const PROFILE_CHANGED = "shcc-profile-changed";
const EMPTY = Object.freeze({ name: "", language: "en", country: "", logo: "" });

const keyOf = (userId) => `${PREFIX}${userId}`;

/** { name, language, country, logo } for one partner; the empty profile when nothing is kept or storage is blocked. */
export const loadProfile = (userId) => {
  if (!userId) return EMPTY;
  try {
    const raw = window.localStorage.getItem(keyOf(userId));
    return raw ? { ...EMPTY, ...JSON.parse(raw) } : EMPTY;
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
    ok = false; // a large logo can fill the storage; the page still works for this visit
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

/** The largest logo the service keeps. */
export const LOGO_MAX_BYTES = 512 * 1024;

/** The organisation's logo to show: the service's, else the one kept in this browser. */
export const logoSrc = (me, profile) => pictureUrl(me?.logoUrl) || profile?.logo || "";

/** The name to greet the partner by: the one they chose, else the one from Google. */
export const displayName = (me, profile) => String(profile?.name || me?.name || "").trim();
