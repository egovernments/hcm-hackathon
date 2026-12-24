import en from "./en.json";
import fr from "./fr.json";
import pt from "./pt.json";
import reportsEn from "./reports.en.json";
import reportsFr from "./reports.fr.json";
import reportsPt from "./reports.pt.json";

/** The i18next namespace DIGIT keeps its localisation messages in. */
const NAMESPACE = "translations";

/** The reports.*.json files are copies of the report service's own wording; translations.test.js keeps them equal. */
const ENGLISH = { ...reportsEn, ...en };
const BUNDLES = { fr: { ...reportsFr, ...fr }, pt: { ...reportsPt, ...pt } };

/**
 * Adds the bundled wording for the current language. Messages already loaded from HCM's
 * localisation service are kept, so wording uploaded there wins over these files.
 * A language covers all its locales (fr_FR, pt_MZ, …); any other one, and any text a file lacks, reads English.
 */
export const registerTranslations = (i18n) => {
  const language = i18n.language || "en_IN";
  i18n.addResourceBundle(language, NAMESPACE, { ...ENGLISH, ...BUNDLES[language.slice(0, 2)] }, true, false);
};
