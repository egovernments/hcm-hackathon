/**
 * English for the message keys the DIGIT UI components translate on their own (BackLink, Dropdown,
 * MultiSelectDropdown). On a DIGIT deployment these come from the localization service; this site has
 * no such service, so without them a screen reader would read "CS_COMMON_BACK".
 * They are registered like the site's own messages: as fallbacks that the service's answers override.
 */
const enDigitLibrary = {
  BPA_SELECTED_TEXT: "selected",
  CLEAR_ALL: "Clear all",
  CS_COMMON_BACK: "Back",
  CS_COMMON_DROPDOWN_OPTIONS: "Options",
  CS_COMMON_SELECT_OPTION: "Select an option",
  MULTISELECT_SELECTED: "selected",
  NO_RESULTS_FOUND: "No results found",
  SELECT_ALL: "Select all",
  SELECTED: "selected",
};

/**
 * The `t` for a DIGIT Dropdown whose options are names (countries, places): names show as they are,
 * and only the Dropdown's own keys ("No results found") are translated.
 */
export const namesOnly = (t) => (key) => (key in enDigitLibrary ? t(key) : key);

export default enDigitLibrary;
