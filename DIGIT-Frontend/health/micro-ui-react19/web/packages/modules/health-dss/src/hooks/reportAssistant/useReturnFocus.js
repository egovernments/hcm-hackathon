import { useEffect } from "react";
import { focusTarget } from "../../services/reportAssistant/focus";

/** Gives the focus back when the window closes. Call it before the effect that moves focus into the window. */
const useReturnFocus = () =>
  useEffect(() => {
    const opener = document.activeElement;
    return () => focusTarget(opener, document)?.focus();
  }, []);

export default useReturnFocus;
