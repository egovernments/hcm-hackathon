/**
 * Google Tag Manager provider (gtm.js): the standard container snippet, loaded only
 * after the person accepts analytics.
 *
 * - Page views come from the Google Analytics tag inside the container (trigger
 *   "Initialization - All Pages"), and Enhanced measurement counts each route change.
 *   page() therefore sends nothing, or every page would be counted twice.
 * - App events are pushed to the dataLayer as { event, ...params }. They reach Google
 *   Analytics only once the container has a tag with a Custom Event trigger for them.
 * - Advertising consent is denied; only analytics storage is granted.
 */
import { removeGaCookies } from "./ga4";

export const createGtmProvider = ({ containerId }) => {
  let loaded = false;
  let granted = false;

  const push = (entry) => {
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push(entry);
  };

  // Consent commands use the gtag form: Tag Manager reads the `arguments` object.
  function gtag() {
    push(arguments); // eslint-disable-line prefer-rest-params
  }

  const load = () => {
    if (loaded) return;
    loaded = true;
    gtag("consent", "default", {
      analytics_storage: "granted",
      ad_storage: "denied",
      ad_user_data: "denied",
      ad_personalization: "denied",
    });
    push({ "gtm.start": new Date().getTime(), event: "gtm.js" });
    const script = document.createElement("script");
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(containerId)}`;
    document.head.appendChild(script);
  };

  return {
    name: "gtm",
    requiresConsent: true,
    setConsent(isGranted) {
      granted = isGranted;
      if (isGranted) {
        load();
        gtag("consent", "update", { analytics_storage: "granted" });
      } else if (loaded) {
        gtag("consent", "update", { analytics_storage: "denied" });
        removeGaCookies();
      }
    },
    page() {
      // Counted by the container's Google Analytics tag; see the note at the top.
    },
    event(name, params) {
      if (!granted || !loaded) return;
      push({ event: name, ...params });
    },
  };
};
