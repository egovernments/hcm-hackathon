import { useTranslation } from "react-i18next";
import { toLocale } from "./dates";
import { diseaseOf, sourceOf } from "./model";

/**
 * Translation helpers for the calendar view.
 * Counted messages use two keys, KEY_ONE and KEY_MANY, with {{count}} in the message.
 */
export const useCalendarText = () => {
  const { t, i18n } = useTranslation();
  const locale = toLocale(i18n?.language);
  const n = (count, key, values = {}) => t(count === 1 ? `${key}_ONE` : `${key}_MANY`, { count, ...values });
  const organisation = (c) => c.organisation || t("SHCC_ORG_UNKNOWN");
  const disease = (key) => t(diseaseOf(key).label);
  const diseaseShort = (key) => t(diseaseOf(key).short);
  const source = (key) => t(sourceOf(key).label);
  const sourceShort = (key) => t(sourceOf(key).short);
  return { t, locale, n, organisation, disease, diseaseShort, source, sourceShort };
};
