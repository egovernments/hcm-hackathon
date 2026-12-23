import React, { useEffect, useRef, useState } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { Button } from "@egovernments/digit-ui-components";
import { RA } from "../../configs/reportAssistant/keys";
import { unreadCount } from "../../services/reportAssistant/notifications";

/** The notifications button with its unread count, and the list that opens under it. */
const NotificationBell = ({ notifications, subjectOf, onOpen, onReadAll, canAsk, onAskPermission }) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const root = useRef(null);
  const unread = unreadCount(notifications);

  useEffect(() => {
    if (!open) return undefined;
    const close = (event) => {
      if (event.key === "Escape" || (event.type === "mousedown" && !root.current.contains(event.target))) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  return (
    <div className="ra-bell" ref={root}>
      <button
        type="button"
        className="ra-bell-button"
        aria-expanded={open}
        aria-label={`${t(RA.NOTIFICATIONS)}: ${unread} ${t(RA.UNREAD)}`}
        onClick={() => setOpen(!open)}
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M12 22a2 2 0 0 0 2-2h-4a2 2 0 0 0 2 2zm6-6v-5c0-3.1-1.6-5.6-4.5-6.3V4a1.5 1.5 0 0 0-3 0v.7C7.6 5.4 6 7.900 6 11v5l-2 2v1h16v-1z" />
        </svg>
        <span>{t(RA.NOTIFICATIONS)}</span>
        {unread > 0 && (
          <span className="ra-bell-count" aria-hidden="true">
            {unread}
          </span>
        )}
      </button>
      {open && (
        <section className="ra-bell-list" aria-label={t(RA.NOTIFICATIONS)}>
          <header>
            <strong>{t(RA.NOTIFICATIONS)}</strong>
            {unread > 0 && <Button variation="link" label={t(RA.MARK_ALL_READ)} onClick={onReadAll} />}
          </header>
          {notifications.length === 0 && <p className="ra-empty">{t(RA.NO_NOTIFICATIONS)}</p>}
          <ul>
            {notifications.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  className={item.readAt ? undefined : "ra-unread"}
                  onClick={() => {
                    setOpen(false);
                    onOpen(item);
                  }}
                >
                  <strong>{t(item.titleCode)}</strong>
                  <span>{subjectOf(item) || t(item.textKey)}</span>
                  <span className="ra-note">{item.createdAt}</span>
                </button>
              </li>
            ))}
          </ul>
          {canAsk && <Button variation="link" label={t(RA.DESKTOP_ALERTS)} onClick={onAskPermission} />}
        </section>
      )}
    </div>
  );
};

NotificationBell.propTypes = {
  notifications: PropTypes.arrayOf(
    PropTypes.shape({
      id: PropTypes.string,
      titleCode: PropTypes.string,
      textKey: PropTypes.string,
      createdAt: PropTypes.string,
      readAt: PropTypes.string,
    }),
  ).isRequired,
  subjectOf: PropTypes.func.isRequired,
  onOpen: PropTypes.func.isRequired,
  onReadAll: PropTypes.func.isRequired,
  canAsk: PropTypes.bool.isRequired,
  onAskPermission: PropTypes.func.isRequired,
};

export default NotificationBell;
