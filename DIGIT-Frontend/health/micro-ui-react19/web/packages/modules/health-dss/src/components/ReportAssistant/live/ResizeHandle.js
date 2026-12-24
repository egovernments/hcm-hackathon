import React, { useRef } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { RA } from "../../../configs/reportAssistant/keys";
import { draggedSize, steppedSize } from "../../../services/reportAssistant/windowSize";

/** The corner to drag, or to move with the arrow keys, to size the window it sits in. */
const ResizeHandle = ({ onSize }) => {
  const { t } = useTranslation();
  const start = useRef(null);
  const sizeOf = (handle) => {
    const { width, height } = handle.parentElement.getBoundingClientRect();
    return { width, height };
  };
  const stop = () => {
    start.current = null;
  };

  return (
    <button
      type="button"
      className="ra-resize"
      aria-label={t(RA.RESIZE)}
      aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown"
      title={t(RA.RESIZE)}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        start.current = { ...sizeOf(event.currentTarget), x: event.clientX, y: event.clientY };
      }}
      onPointerMove={(event) => start.current && onSize(draggedSize(start.current, { x: event.clientX, y: event.clientY }))}
      onPointerUp={stop}
      onPointerCancel={stop}
      onKeyDown={(event) => {
        const size = steppedSize(sizeOf(event.currentTarget), event.key);
        if (!size) return;
        event.preventDefault();
        onSize(size);
      }}
    />
  );
};

ResizeHandle.propTypes = { onSize: PropTypes.func.isRequired };

export default ResizeHandle;
