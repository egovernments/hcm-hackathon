/**
 * Google Analytics 4 provider (gtag.js).
 *
 * - The gtag.js script is not loaded until consent is granted, so no request reaches
 *   Google and no _ga cookie is set before the person accepts.
 * - Page views are Google Analytics' own: the first one when gtag.js starts, and the
 *   rest from the stream's Enhanced measurement ("Page changes based on browser history
 *   events", on by default), which sees each route change. Sending them here as well
 *   would count every page twice, so page() sends nothing.
 * - Advertising features and Google signals are off: this is product telemetry only.
 */
const GA_COOKIE_PREFIXES = ["_ga", "_gid", "_gat"];

export const removeGaCookies = () => {
  document.cookie.split(";").forEach((cookie) => {
    const name = cookie.split("=")[0].trim();
    if (GA_COOKIE_PREFIXES.some((prefix) => name.startsWith(prefix))) {
      const host = window.location.hostname;
      const parts = host.split(".");
      const domains = ["", host, ...parts.map((_, i) => "." + parts.slice(i).join("."))];
      domains.forEach((domain) => {
        document.cookie = `${name}=; Max-Age=0; path=/${domain ? `; domain=${domain}` : ""}`;
      });
    }
  });
};

export const createGa4Provider = ({ measurementId, debug = false }) => {
  let loaded = false;
  let granted = false;

  // Standard gtag snippet. It must push the `arguments` object (not an array): that is what gtag.js reads.
  function gtag() {
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push(arguments); // eslint-disable-line prefer-rest-params
  }

  const load = () => {
    if (loaded) return;
    loaded = true;
    window.gtag = gtag;
    gtag("consent", "default", {
      analytics_storage: "granted",
      ad_storage: "denied",
      ad_user_data: "denied",
      ad_personalization: "denied",
    });
    gtag("js", new Date());
    gtag("config", measurementId, {
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
      // GA4 turns DebugView on whenever debug_mode is present, even as false, so only add it when wanted.
      ...(debug ? { debug_mode: true } : {}),
    });
    const script = document.createElement("script");
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(measurementId)}`;
    document.head.appendChild(script);
  };

  return {
    name: "ga4",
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
      // Counted by Google Analytics itself; see the note at the top.
    },
    event(name, params) {
      if (!granted || !loaded) return;
      gtag("event", name, params);
    },
  };
};
