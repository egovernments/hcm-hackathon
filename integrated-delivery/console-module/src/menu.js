/* A way to reach the screens without typing the address, in this copy of the console only.

   The console draws its home page cards and its side menu from the entries its access service returns for
   the signed-in user's roles. Those entries are master data shared by every team, so none are added there.
   Instead the hook that reads them is wrapped here and four entries are appended in the browser, for every
   signed-in user: they do not depend on HCM returning anything for the user's roles. */
import { useMemo } from "react";
import { getI18n } from "react-i18next";
import { MENU_GROUP, MENU_TEXT, SCREENS, menuEntries, screenPathIn, withMenuEntries } from "./logic";

export { SCREENS };
export const screenPath = (code) => screenPathIn(window.contextPath, code);

function addText() {
  const i18n = getI18n();
  if (!i18n) return;
  const put = (language) => { if (language) i18n.addResources(language, "translations", MENU_TEXT); };
  put(i18n.language);
  i18n.on("languageChanged", put);
  // The shell fills in its own text after loading; ours is put back if a later load replaces the bundle.
  i18n.store?.on?.("added", (language) => {
    if (i18n.getResource(language, "translations", MENU_GROUP) !== MENU_TEXT[MENU_GROUP]) put(language);
  });
}

export function addMenuEntries() {
  const hooks = window.Digit?.Hooks;
  const original = hooks?.useAccessControl;
  if (!original || original.idel) return false;
  const useAccessControlWithScreens = (...args) => {
    const result = original(...args);
    const loading = !!result?.isLoading;
    const answered = result?.data;
    const data = useMemo(
      () => withMenuEntries({ isLoading: loading, data: answered }, menuEntries(window.contextPath)).data,
      [answered, loading]);
    return loading ? result : { ...result, isLoading: false, data };
  };
  useAccessControlWithScreens.idel = true;
  try {
    hooks.useAccessControl = useAccessControlWithScreens;
  } catch (e) {
    return false;
  }
  if (window.Digit.Hooks.useAccessControl !== useAccessControlWithScreens) return false;
  addText();
  return true;
}
