import React, { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@egovernments/digit-ui-components";
import { RA } from "../../configs/reportAssistant/keys";
import useDesktopPermission from "../../hooks/reportAssistant/useDesktopPermission";
import { offersDesktop } from "../../services/reportAssistant/notifications";

const DECLINED = "HCM_RA_DESKTOP_DECLINED";
const ANSWERS = { default: RA.NOTIFY_ASK_TEXT, granted: RA.NOTIFY_ON, denied: RA.NOTIFY_BLOCKED };

/** Offers desktop messages, in the page itself so that it covers nothing. Someone who said no is not asked here again. */
const DesktopAsk = () => {
  const { t } = useTranslation();
  const { permission, ask } = useDesktopPermission();
  const [offered, setOffered] = useState(() => offersDesktop(permission, window.localStorage.getItem(DECLINED)));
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
    <div className="ra ra-row ra-notice ra-offer">
      <p ref={text} role="status" tabIndex={-1}>
        {t(ANSWERS[permission])}
      </p>
      {permission === "default" ? (
        <>
          <Button variation="secondary" size="medium" label={t(RA.NOTIFY_ASK)} onClick={ask} />
          <Button variation="link" size="medium" label={t(RA.NOTIFY_NOT_NOW)} onClick={decline} />
        </>
      ) : (
        <Button variation="link" size="medium" label={t(RA.CLOSE)} onClick={() => setOffered(false)} />
      )}
    </div>
  );
};

export default DesktopAsk;
