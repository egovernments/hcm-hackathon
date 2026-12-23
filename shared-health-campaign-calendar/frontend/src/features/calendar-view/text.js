import { useTranslation } from "react-i18next";
import { toLocale } from "./dates";
import { DIGIT_HCM_ORG, diseaseOf, orgKey, sourceOf } from "./model";

/**
 * Translation helpers for the calendar view.
 * Counted messages use two keys, KEY_ONE and KEY_MANY, with {{count}} in the message.
 */
export const useCalendarText = () => {
  const { t, i18n } = useTranslation();
  const locale = toLocale(i18n?.language);
  const n = (count, key, values = {}) => t(count === 1 ? `${key}_ONE` : `${key}_MANY`, { count, ...values });
  // An organisation filter key (see orgKey) as words.
  const orgLabel = (key) => (key === DIGIT_HCM_ORG ? t("SHCC_ORG_DIGIT_HCM") : key || t("SHCC_ORG_UNKNOWN"));
  const organisation = (c) => orgLabel(orgKey(c));
  const disease = (key) => t(diseaseOf(key).label);
  const diseaseShort = (key) => t(diseaseOf(key).short);
  const source = (key) => t(sourceOf(key).label);
  const sourceShort = (key) => t(sourceOf(key).short);
  return { t, locale, n, organisation, orgLabel, disease, diseaseShort, source, sourceShort };
};
