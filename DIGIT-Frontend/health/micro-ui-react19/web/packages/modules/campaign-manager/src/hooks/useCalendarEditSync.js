import React, { useState } from "react";
import { CalendarShareRetryPopUp } from "../components/CalendarSharePopUps";
import { syncCampaignEditToCalendar } from "../utils/campaignCalendar";

// Keeps the Shared Health Campaign Calendar in step with a campaign edited or cancelled in Console.
//
// syncAfterEdit(args, next) syncs the campaign (args as syncCampaignEditToCalendar takes them),
// then calls next, the screen's usual step after the save. When the calendar call fails, next
// waits behind retryPopUp: Retry tries again, Continue without calendar (or closing) goes on. The
// HCM save stands either way. isSyncing is true during the first try, for the screen's loader.
const useCalendarEditSync = () => {
  const [failed, setFailed] = useState(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isRetrying, setIsRetrying] = useState(false);

  const syncAfterEdit = async (args, next) => {
    setIsSyncing(true);
    const result = await syncCampaignEditToCalendar(args);
    setIsSyncing(false);
    if (result.ok) {
      next?.();
    } else {
      setFailed({ args, next });
    }
    return result;
  };

  const retry = async () => {
    if (!failed || isRetrying) return;
    setIsRetrying(true);
    const result = await syncCampaignEditToCalendar(failed.args);
    setIsRetrying(false);
    if (result.ok) {
      setFailed(null);
      failed.next?.();
    }
  };

  const skip = () => {
    if (!failed || isRetrying) return;
    setFailed(null);
    failed.next?.();
  };

  const retryPopUp = failed ? (
    <CalendarShareRetryPopUp variant="edit" onRetry={retry} onSkip={skip} isRetrying={isRetrying} />
  ) : null;

  return { syncAfterEdit, isSyncing, retryPopUp };
};

export default useCalendarEditSync;
