import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { CalendarSharePopUp, CalendarShareRetryPopUp } from "../src/components/CalendarSharePopUps";

const click = (id) => fireEvent.click(document.getElementById(id));

describe("CalendarSharePopUp", () => {
  const setup = () => {
    const handlers = { onShare: jest.fn(), onDecline: jest.fn(), onClose: jest.fn() };
    render(<CalendarSharePopUp {...handlers} />);
    return handlers;
  };

  it("asks the question as a default popup, not an alert", () => {
    setup();
    expect(screen.getByRole("dialog").getAttribute("data-type")).toBe("default");
    expect(screen.getByText("HCM_CALENDAR_SHARE_HEADING")).toBeTruthy();
    expect(screen.getByText("HCM_CALENDAR_SHARE_MESSAGE")).toBeTruthy();
    expect(screen.getByText("HCM_CALENDAR_SHARE_ACCEPT")).toBeTruthy();
    expect(screen.getByText("HCM_CALENDAR_SHARE_DECLINE")).toBeTruthy();
  });

  it("shares only when the owner accepts", () => {
    const handlers = setup();
    click("campaign-details-calendar-share-accept");
    expect(handlers.onShare).toHaveBeenCalledTimes(1);
    expect(handlers.onDecline).not.toHaveBeenCalled();
  });

  it("declines without sharing", () => {
    const handlers = setup();
    click("campaign-details-calendar-share-decline");
    expect(handlers.onDecline).toHaveBeenCalledTimes(1);
    expect(handlers.onShare).not.toHaveBeenCalled();
  });

  it("closing neither shares nor declines", () => {
    const handlers = setup();
    fireEvent.click(screen.getByLabelText("close"));
    expect(handlers.onClose).toHaveBeenCalledTimes(1);
    expect(handlers.onShare).not.toHaveBeenCalled();
    expect(handlers.onDecline).not.toHaveBeenCalled();
  });
});

describe("CalendarShareRetryPopUp", () => {
  const setup = (isRetrying) => {
    const handlers = { onRetry: jest.fn(), onSkip: jest.fn() };
    render(<CalendarShareRetryPopUp {...handlers} isRetrying={isRetrying} />);
    return handlers;
  };

  it("explains the failure as a default popup", () => {
    setup();
    expect(screen.getByRole("dialog").getAttribute("data-type")).toBe("default");
    expect(screen.getByText("HCM_CALENDAR_SHARE_FAILED_HEADING")).toBeTruthy();
    expect(screen.getByText("HCM_CALENDAR_SHARE_FAILED_MESSAGE")).toBeTruthy();
  });

  it("retries and skips", () => {
    const handlers = setup(false);
    click("campaign-details-calendar-share-retry");
    click("campaign-details-calendar-share-skip");
    expect(handlers.onRetry).toHaveBeenCalledTimes(1);
    expect(handlers.onSkip).toHaveBeenCalledTimes(1);
  });

  it("closing skips, since the campaign is already saved", () => {
    const handlers = setup(false);
    fireEvent.click(screen.getByLabelText("close"));
    expect(handlers.onSkip).toHaveBeenCalledTimes(1);
  });

  it("disables both buttons while a retry is running", () => {
    const handlers = setup(true);
    expect(document.getElementById("campaign-details-calendar-share-retry").disabled).toBe(true);
    expect(document.getElementById("campaign-details-calendar-share-skip").disabled).toBe(true);
    click("campaign-details-calendar-share-retry");
    expect(handlers.onRetry).not.toHaveBeenCalled();
  });
});

describe("CalendarShareRetryPopUp after an edit", () => {
  const setup = () => {
    const handlers = { onRetry: jest.fn(), onSkip: jest.fn() };
    render(<CalendarShareRetryPopUp {...handlers} variant="edit" />);
    return handlers;
  };

  it("says the changes are saved, not that the campaign was created", () => {
    setup();
    expect(screen.getByText("HCM_CALENDAR_SHARE_EDIT_FAILED_HEADING")).toBeTruthy();
    expect(screen.getByText("HCM_CALENDAR_SHARE_EDIT_FAILED_MESSAGE")).toBeTruthy();
    expect(screen.queryByText("HCM_CALENDAR_SHARE_FAILED_HEADING")).toBeNull();
    expect(screen.getByText("HCM_CALENDAR_SHARE_RETRY")).toBeTruthy();
    expect(screen.getByText("HCM_CALENDAR_SHARE_SKIP")).toBeTruthy();
  });

  it("has its own button ids", () => {
    const handlers = setup();
    click("campaign-edit-calendar-sync-retry");
    click("campaign-edit-calendar-sync-skip");
    expect(handlers.onRetry).toHaveBeenCalledTimes(1);
    expect(handlers.onSkip).toHaveBeenCalledTimes(1);
    expect(document.getElementById("campaign-details-calendar-share-retry")).toBeNull();
  });

  it("falls back to the create wording for an unknown variant", () => {
    render(<CalendarShareRetryPopUp onRetry={jest.fn()} onSkip={jest.fn()} variant="other" />);
    expect(screen.getByText("HCM_CALENDAR_SHARE_FAILED_HEADING")).toBeTruthy();
  });
});
