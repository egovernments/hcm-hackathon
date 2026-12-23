/**
 * Google Identity Services: loads Google's script once and draws its sign-in button.
 * Google gives back an ID token; the calendar service checks it and answers with its own token.
 */
const SCRIPT = "https://accounts.google.com/gsi/client";
let loading = null;

export const loadGoogleScript = () => {
  if (window.google?.accounts?.id) return Promise.resolve(window.google);
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = SCRIPT;
      script.async = true;
      script.defer = true;
      script.onload = () => (window.google?.accounts?.id ? resolve(window.google) : reject(new Error("Google sign-in did not load")));
      script.onerror = () => {
        loading = null;
        reject(new Error("Google sign-in did not load"));
      };
      document.head.appendChild(script);
    });
  }
  return loading;
};

/** Draws Google's button in `element`; `onIdToken` gets the ID token after the person signs in. */
export const renderGoogleButton = async (element, clientId, onIdToken) => {
  const google = await loadGoogleScript();
  google.accounts.id.initialize({ client_id: clientId, callback: (res) => res?.credential && onIdToken(res.credential) });
  // "Continue with Google", the card's full width; Google shows "Continue as <name>" once it knows the account.
  google.accounts.id.renderButton(element, { theme: "outline", size: "large", text: "continue_with", shape: "rectangular", width: element.clientWidth || 382 });
};

/** For tests: forget the loaded script. */
export const resetGoogleScript = () => {
  loading = null;
};
