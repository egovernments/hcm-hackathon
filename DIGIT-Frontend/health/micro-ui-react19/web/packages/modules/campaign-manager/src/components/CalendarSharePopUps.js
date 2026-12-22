import React from "react";
import { useTranslation } from "react-i18next";
import { Button, CardText, PopUp } from "@egovernments/digit-ui-components";
import { I18N_KEYS } from "../utils/i18nKeyConstants";

// Popups for the Shared Health Campaign Calendar, shown on the campaign summary screen.

const Message = ({ text }) => (
  <div>
    <CardText style={{ margin: 0 }}>{text}</CardText>
  </div>
);

// Asked before the final create: nothing is shared unless the owner says so.
// onShare / onDecline start the create with that answer; onClose cancels the create.
export const CalendarSharePopUp = ({ onShare, onDecline, onClose }) => {
  const { t } = useTranslation();
  const keys = I18N_KEYS.CAMPAIGN_CREATE;
  return (
    <PopUp
      type={"default"}
      heading={t(keys.HCM_CALENDAR_SHARE_HEADING)}
      children={[<Message key="calendar-share-message" text={t(keys.HCM_CALENDAR_SHARE_MESSAGE)} />]}
      onOverlayClick={onClose}
      onClose={onClose}
      footerclassName={"hierarchy-change-popup-footer"}
      equalWidthButtons={true}
      footerChildren={[
        <Button
          key="calendar-share-decline"
          type="button"
          size="large"
          variation="secondary"
          label={t(keys.HCM_CALENDAR_SHARE_DECLINE)}
          title={t(keys.HCM_CALENDAR_SHARE_DECLINE)}
          onClick={onDecline}
          id="campaign-details-calendar-share-decline"
        />,
        <Button
          key="calendar-share-accept"
          type="button"
          size="large"
          variation="primary"
          label={t(keys.HCM_CALENDAR_SHARE_ACCEPT)}
          title={t(keys.HCM_CALENDAR_SHARE_ACCEPT)}
          onClick={onShare}
          id="campaign-details-calendar-share-accept"
        />,
      ]}
    />
  );
};

// Shown when HCM saved the campaign but the calendar call failed. The HCM save stands either way,
// so closing it is the same as continuing without the calendar.
export const CalendarShareRetryPopUp = ({ onRetry, onSkip, isRetrying = false }) => {
  const { t } = useTranslation();
  const keys = I18N_KEYS.CAMPAIGN_CREATE;
  return (
    <PopUp
      type={"default"}
      heading={t(keys.HCM_CALENDAR_SHARE_FAILED_HEADING)}
      children={[<Message key="calendar-share-failed-message" text={t(keys.HCM_CALENDAR_SHARE_FAILED_MESSAGE)} />]}
      onOverlayClick={onSkip}
      onClose={onSkip}
      footerclassName={"hierarchy-change-popup-footer"}
      equalWidthButtons={true}
      footerChildren={[
        <Button
          key="calendar-share-skip"
          type="button"
          size="large"
          variation="secondary"
          label={t(keys.HCM_CALENDAR_SHARE_SKIP)}
          title={t(keys.HCM_CALENDAR_SHARE_SKIP)}
          onClick={onSkip}
          isDisabled={isRetrying}
          id="campaign-details-calendar-share-skip"
        />,
        <Button
          key="calendar-share-retry"
          type="button"
          size="large"
          variation="primary"
          label={t(keys.HCM_CALENDAR_SHARE_RETRY)}
          title={t(keys.HCM_CALENDAR_SHARE_RETRY)}
          onClick={onRetry}
          isDisabled={isRetrying}
          id="campaign-details-calendar-share-retry"
        />,
      ]}
    />
  );
};
