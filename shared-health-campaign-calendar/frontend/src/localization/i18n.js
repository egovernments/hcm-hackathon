import en from "./en";

/**
 * Adds the bundled messages to the i18next instance that initLibraries() created.
 * Bundles are added as "fallback" data: deep=true, overwrite=false, so messages already
 * loaded from DIGIT's localization service win.
 */
export const registerBundledMessages = () => {
  const i18n = window.i18next;
  if (!i18n) return;
  const languages = new Set([i18n.language, window.Digit?.Utils?.getDefaultLanguage?.(), "en_IN", "en"].filter(Boolean));
  languages.forEach((lng) => i18n.addResourceBundle(lng, "translations", en, true, false));
};
