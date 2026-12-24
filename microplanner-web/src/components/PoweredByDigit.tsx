// "Powered by DIGIT", as DIGIT's own apps show it in their footer: the microplanner is built on DIGIT HCM.
// The image is kept in this app (public/digit-footer.png, or VITE_DIGIT_LOGO_URL); if it can't load, the words
// stay. It links to DIGIT only when VITE_DIGIT_HOME_URL is set.

import { useState } from "react";
import { config } from "../config";

export function PoweredByDigit() {
  const [broken, setBroken] = useState(false);
  const mark = broken ? (
    <span className="digit-footer-words">
      Powered by <strong>DIGIT</strong>
    </span>
  ) : (
    <img src={config.digit.logoUrl} alt="Powered by DIGIT" height={28} onError={() => setBroken(true)} />
  );
  return (
    <footer className="digit-footer">
      {config.digit.homeUrl ? (
        <a href={config.digit.homeUrl} target="_blank" rel="noopener noreferrer" aria-label="Powered by DIGIT">
          {mark}
        </a>
      ) : (
        <span aria-label="Powered by DIGIT">{mark}</span>
      )}
    </footer>
  );
}
