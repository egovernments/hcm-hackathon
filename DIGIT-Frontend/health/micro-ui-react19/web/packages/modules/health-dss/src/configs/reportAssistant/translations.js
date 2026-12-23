import en from "./en.json";
import fr from "./fr.json";

/** The i18next namespace DIGIT keeps its localisation messages in. */
const NAMESPACE = "translations";

/**
 * Adds the bundled wording for the current language. Messages already loaded from HCM's
 * localisation service are kept, so wording uploaded there wins over these files.
 * French is used for any French locale (fr_FR, fr_MZ, …); everything else gets English.
 */
export const registerTranslations = (i18n) => {
  const language = i18n.language || "en_IN";
  i18n.addResourceBundle(language, NAMESPACE, language.startsWith("fr") ? fr : en, true, false);
};
