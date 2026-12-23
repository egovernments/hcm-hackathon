/**
 * The site's language: the active languages of master-data Languages (English, French, Portuguese, Kiswahili).
 * English is bundled with the site; each other language is its own download, fetched the first time it is shown.
 * The choice is kept in this browser ("shcc-language"); a first visit follows the browser's own languages.
 * A message missing in a language shows in English (i18next's fallback language, DIGIT's "en_IN").
 */
import { getConfig } from "../config/appConfig";
import { masterData } from "../config/masterData";

export const LANGUAGE_KEY = "shcc-language";
const NS = "translations";
// The i18next language of each code; dates and numbers are written in it too (toLocale). English keeps DIGIT's own
// ("en_IN" by default); Portuguese follows Mozambique's conventions.
const TAGS = { fr: "fr", pt: "pt_MZ", sw: "sw" };

const load = (code) => import(/* webpackChunkName: "lang-[request]", webpackInclude: /[\\/](fr|pt|sw)\.js$/ */ `./${code}.js`);

/** The languages people can choose: master-data's active ones that the site has messages for. */
export const siteLanguages = () => masterData.Languages.filter((l) => l.active && (l.code === "en" || TAGS[l.code]));
const offered = (code) => siteLanguages().some((l) => l.code === code);
const tagOf = (code) => (code === "en" ? window.Digit?.Utils?.getDefaultLanguage?.() || "en_IN" : TAGS[code]);

/** The code of the language the site shows now: "en", "fr", "pt" or "sw". */
export const currentLanguage = () => Object.keys(TAGS).find((code) => TAGS[code] === window.i18next?.language) || "en";

/** The language to start in: the one chosen before in this browser, else the browser's own, else the site's default. */
export const startLanguage = (nav = window.navigator) => {
  let kept = null;
  try {
    kept = localStorage.getItem(LANGUAGE_KEY);
  } catch {
    kept = null;
  }
  if (offered(kept)) return kept;
  const wanted = (nav?.languages?.length ? nav.languages : [nav?.language]).map((l) => String(l || "").split(/[-_]/)[0].toLowerCase());
  const browser = wanted.find(offered);
  if (browser) return browser;
  const fallback = String(getConfig("LOCALE_DEFAULT") || "en").split(/[-_]/)[0].toLowerCase();
  return offered(fallback) ? fallback : "en";
};

/**
 * Shows the site in `code`. With `remember`, the choice is kept in this browser. Rejects when that language's
 * messages cannot be downloaded; the site then stays as it was.
 */
export const setLanguage = async (code, { remember = true } = {}) => {
  const i18n = window.i18next;
  if (!i18n || !offered(code)) return;
  const tag = tagOf(code);
  if (code !== "en" && !i18n.hasResourceBundle(tag, NS)) {
    const { default: messages } = await load(code);
    i18n.addResourceBundle(tag, NS, messages, true, true);
  }
  await i18n.changeLanguage(tag);
  document.documentElement.lang = code;
  if (!remember) return;
  try {
    localStorage.setItem(LANGUAGE_KEY, code);
  } catch {
    // Storage blocked: the choice lasts this visit only.
  }
};
