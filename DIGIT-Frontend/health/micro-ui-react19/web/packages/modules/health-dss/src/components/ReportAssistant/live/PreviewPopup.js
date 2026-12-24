import React, { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { RA } from "../../../configs/reportAssistant/keys";
import { focusTarget } from "../../../services/reportAssistant/focus";

/** A window over the page. The page behind it is switched off until it closes; focus then goes back to where it was. */
const PreviewPopup = ({ title, subtitle, className, onClose, children }) => {
  const { t } = useTranslation();
  const panel = useRef(null);

  useEffect(() => {
    const opener = document.activeElement;
    const behind = [...document.body.children].filter((part) => !part.inert && !part.contains(panel.current));
    const switchOff = (off) => behind.forEach((part) => (part.inert = off));
    switchOff(true);
    panel.current.focus();
    return () => {
      switchOff(false);
      focusTarget(opener, document)?.focus();
    };
  }, []);
  useEffect(() => {
    const onKey = (event) => {
      // Under another window this one is switched off, and that window has the key to itself.
      if (event.key !== "Escape" || panel.current.closest("[inert]")) return;
      event.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // On the page itself, so that the chat window's own box does not hold it.
  return createPortal(
    <div className="ra ra-portal">
      <div className="ra-overlay">
        <div className={className ? `ra-popup ${className}` : "ra-popup"} role="dialog" aria-modal="true" ref={panel} tabIndex={-1} aria-label={title}>
          <header>
            <div>
              <h2>{title}</h2>
              <p className="ra-note">{subtitle}</p>
            </div>
            <button type="button" className="ra-close" aria-label={t(RA.CLOSE)} onClick={onClose}>
              ✕
            </button>
          </header>
          {children}
        </div>
      </div>
    </div>,
    document.body
  );
};

PreviewPopup.propTypes = {
  title: PropTypes.string.isRequired,
  subtitle: PropTypes.string,
  className: PropTypes.string,
  onClose: PropTypes.func.isRequired,
  children: PropTypes.node.isRequired,
};

export default PreviewPopup;
