// "Powered by DIGIT", as DIGIT's own apps show it in their footer: the microplanner is built on DIGIT HCM.
// The image comes from DIGIT's asset server (a setting); if it can't load, the words stay.

import { useState } from "react";
import { config } from "../config";

export function PoweredByDigit() {
  const [broken, setBroken] = useState(false);
  return (
    <footer className="digit-footer">
      <a href={config.digit.homeUrl} target="_blank" rel="noopener noreferrer" aria-label="Powered by DIGIT">
        {broken ? (
          <span className="digit-footer-words">
            Powered by <strong>DIGIT</strong>
          </span>
        ) : (
          <img src={config.digit.logoUrl} alt="Powered by DIGIT" height={28} onError={() => setBroken(true)} />
        )}
      </a>
    </footer>
  );
}
