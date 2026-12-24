import React from "react";
import { useTranslation } from "react-i18next";
import { Button, CardText, PopUp } from "@egovernments/digit-ui-components";
import { I18N_KEYS } from "../utils/i18nKeyConstants";

// Popups for the Shared Health Campaign Calendar: the share question on the campaign summary
// screen, and the retry popup shown after a create or an edit the calendar did not take.

const keys = I18N_KEYS.CAMPAIGN_CREATE;

const Message = ({ text }) => (
  <div>
    <CardText style={{ margin: 0 }}>{text}</CardText>
  </div>
);

// Asked before the final create: nothing is shared unless the owner says so.
// onShare / onDecline start the create with that answer; onClose cancels the create.
export const CalendarSharePopUp = ({ onShare, onDecline, onClose }) => {
  const { t } = useTranslation();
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

// create: the campaign summary screen, after the final create.
// edit: any screen that edits or cancels a shared campaign.
const RETRY_VARIANTS = {
  create: {
    heading: keys.HCM_CALENDAR_SHARE_FAILED_HEADING,
    message: keys.HCM_CALENDAR_SHARE_FAILED_MESSAGE,
    idPrefix: "campaign-details-calendar-share",
  },
  edit: {
    heading: keys.HCM_CALENDAR_SHARE_EDIT_FAILED_HEADING,
    message: keys.HCM_CALENDAR_SHARE_EDIT_FAILED_MESSAGE,
    idPrefix: "campaign-edit-calendar-sync",
  },
};

// Shown when HCM saved the campaign but the calendar call failed. The HCM save stands either way,
// so closing it is the same as continuing without the calendar.
export const CalendarShareRetryPopUp = ({ onRetry, onSkip, isRetrying = false, variant = "create" }) => {
  const { t } = useTranslation();
  const { heading, message, idPrefix } = RETRY_VARIANTS[variant] || RETRY_VARIANTS.create;
  return (
    <PopUp
      type={"default"}
      heading={t(heading)}
      children={[<Message key="calendar-share-failed-message" text={t(message)} />]}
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
          id={`${idPrefix}-skip`}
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
          id={`${idPrefix}-retry`}
        />,
      ]}
    />
  );
};
