import React, { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { RA } from "../../../configs/reportAssistant/keys";

/** A window over the page, large enough to read a preview. The buttons and the chat box stay in view below it. */
const PreviewPopup = ({ title, subtitle, onClose, footer, children }) => {
  const { t } = useTranslation();
  const panel = useRef(null);

  useEffect(() => {
    panel.current.focus();
    const onKey = (event) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // Focus moves in once, when the window opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // On the page itself, so that the chat window's own box does not hold it.
  return createPortal(
    <div className="ra ra-portal">
      <div className="ra-overlay">
        <div className="ra-popup ra-preview-popup" role="dialog" aria-modal="true" ref={panel} tabIndex={-1} aria-label={title}>
          <header>
            <div>
              <h2>{title}</h2>
              <p className="ra-note">{subtitle}</p>
            </div>
            <button type="button" className="ra-close" aria-label={t(RA.CLOSE)} onClick={onClose}>
              ✕
            </button>
          </header>
          <div className="ra-preview-body">{children}</div>
          <footer>{footer}</footer>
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
  footer: PropTypes.node.isRequired,
  children: PropTypes.node.isRequired,
};

export default PreviewPopup;
