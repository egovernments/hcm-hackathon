import React, { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { RA } from "../../../configs/reportAssistant/keys";

/** A window over the page. Focus goes back to where it was when the window closes. */
const PreviewPopup = ({ title, subtitle, onClose, children }) => {
  const { t } = useTranslation();
  const panel = useRef(null);

  useEffect(() => {
    const before = document.activeElement;
    panel.current.focus();
    const onKey = (event) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      before?.focus();
    };
    // Focus moves in once, when the window opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // On the page itself, so that the chat window's own box does not hold it.
  return createPortal(
    <div className="ra ra-portal">
      <div className="ra-overlay">
        <div className="ra-popup" role="dialog" aria-modal="true" ref={panel} tabIndex={-1} aria-label={title}>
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
  onClose: PropTypes.func.isRequired,
  children: PropTypes.node.isRequired,
};

export default PreviewPopup;
