import React, { useEffect, useRef, useState } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { Button } from "@egovernments/digit-ui-components";
import { RA } from "../../configs/reportAssistant/keys";

const DECLINED = "HCM_RA_DESKTOP_DECLINED";
const ANSWERS = { default: RA.NOTIFY_ASK_TEXT, granted: RA.NOTIFY_ON, denied: RA.NOTIFY_BLOCKED };

/** Offers desktop messages while a report is being made. Someone who said no is not asked here again. */
const DesktopAsk = ({ permission, onAsk }) => {
  const { t } = useTranslation();
  const [offered, setOffered] = useState(() => permission === "default" && !window.localStorage.getItem(DECLINED));
  const text = useRef(null);

  useEffect(() => {
    // The button just pressed is gone, so the keyboard continues from the answer.
    if (offered && permission !== "default") text.current.focus();
  }, [offered, permission]);

  if (!offered) return null;
  const decline = () => {
    window.localStorage.setItem(DECLINED, "true");
    setOffered(false);
  };
  return (
    <div className="ra-row">
      <p ref={text} role="status" tabIndex={-1}>
        {t(ANSWERS[permission])}
      </p>
      {permission === "default" && (
        <>
          <Button variation="secondary" size="medium" label={t(RA.NOTIFY_ASK)} onClick={onAsk} />
          <Button variation="link" size="medium" label={t(RA.NOTIFY_NOT_NOW)} onClick={decline} />
        </>
      )}
    </div>
  );
};

DesktopAsk.propTypes = { permission: PropTypes.string.isRequired, onAsk: PropTypes.func.isRequired };

export default DesktopAsk;
