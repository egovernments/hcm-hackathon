import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import useCalendarEditSync from "../src/hooks/useCalendarEditSync";
import { syncCampaignEditToCalendar } from "../src/utils/campaignCalendar";

jest.mock("../src/utils/campaignCalendar", () => ({ syncCampaignEditToCalendar: jest.fn() }));

const ARGS = { tenantId: "mz", campaignId: "c1" };

// A screen that saves, then syncs before going on
const Screen = ({ next }) => {
  const { syncAfterEdit, isSyncing, retryPopUp } = useCalendarEditSync();
  return (
    <div>
      <button type="button" id="save" onClick={() => syncAfterEdit(ARGS, next)}>
        save
      </button>
      {isSyncing && <span>syncing</span>}
      {retryPopUp}
    </div>
  );
};

const click = async (id) => {
  await act(async () => {
    fireEvent.click(document.getElementById(id));
  });
};

describe("useCalendarEditSync", () => {
  let next;

  beforeEach(() => {
    next = jest.fn();
    syncCampaignEditToCalendar.mockReset();
    render(<Screen next={next} />);
  });

  it("goes on once the calendar has the change", async () => {
    syncCampaignEditToCalendar.mockResolvedValue({ ok: true });
    await click("save");
    expect(syncCampaignEditToCalendar).toHaveBeenCalledWith(ARGS);
    expect(next).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("goes on at once for a campaign that is not shared", async () => {
    syncCampaignEditToCalendar.mockResolvedValue({ ok: true, skipped: true });
    await click("save");
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("says it is syncing during the first try", async () => {
    let finish;
    syncCampaignEditToCalendar.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    await click("save");
    expect(screen.getByText("syncing")).toBeTruthy();
    await act(async () => finish({ ok: true }));
    expect(screen.queryByText("syncing")).toBeNull();
  });

  it("holds the next step behind the edit popup when the calendar fails", async () => {
    syncCampaignEditToCalendar.mockResolvedValue({ ok: false, errorCode: "CAMPAIGN_CALENDAR_TIMEOUT" });
    await click("save");
    expect(next).not.toHaveBeenCalled();
    expect(screen.getByText("HCM_CALENDAR_SHARE_EDIT_FAILED_HEADING")).toBeTruthy();
  });

  it("retries with the same details and goes on when that works", async () => {
    syncCampaignEditToCalendar.mockResolvedValueOnce({ ok: false, errorCode: "X" }).mockResolvedValueOnce({ ok: true });
    await click("save");
    await click("campaign-edit-calendar-sync-retry");
    expect(syncCampaignEditToCalendar).toHaveBeenNthCalledWith(2, ARGS);
    expect(next).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps the popup when the retry fails too", async () => {
    syncCampaignEditToCalendar.mockResolvedValue({ ok: false, errorCode: "X" });
    await click("save");
    await click("campaign-edit-calendar-sync-retry");
    expect(next).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(document.getElementById("campaign-edit-calendar-sync-retry").disabled).toBe(false);
  });

  it("disables the buttons while a retry runs and ignores a second click", async () => {
    let finish;
    syncCampaignEditToCalendar.mockResolvedValueOnce({ ok: false, errorCode: "X" }).mockReturnValueOnce(
      new Promise((resolve) => (finish = resolve))
    );
    await click("save");
    await click("campaign-edit-calendar-sync-retry");
    expect(document.getElementById("campaign-edit-calendar-sync-retry").disabled).toBe(true);
    expect(document.getElementById("campaign-edit-calendar-sync-skip").disabled).toBe(true);
    await act(async () => finish({ ok: true }));
    expect(syncCampaignEditToCalendar).toHaveBeenCalledTimes(2);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("goes on without the calendar when the owner skips", async () => {
    syncCampaignEditToCalendar.mockResolvedValue({ ok: false, errorCode: "X" });
    await click("save");
    await click("campaign-edit-calendar-sync-skip");
    expect(next).toHaveBeenCalledTimes(1);
    expect(syncCampaignEditToCalendar).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("treats closing the popup as skipping", async () => {
    syncCampaignEditToCalendar.mockResolvedValue({ ok: false, errorCode: "X" });
    await click("save");
    await act(async () => {
      fireEvent.click(screen.getByLabelText("close"));
    });
    expect(next).toHaveBeenCalledTimes(1);
  });
});

describe("useCalendarEditSync without a next step", () => {
  it("syncs and fails quietly", async () => {
    syncCampaignEditToCalendar.mockReset();
    syncCampaignEditToCalendar.mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce({ ok: false, errorCode: "X" });
    render(<Screen />);
    await click("save");
    await click("save");
    await click("campaign-edit-calendar-sync-skip");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
