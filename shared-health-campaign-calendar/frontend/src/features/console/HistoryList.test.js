import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import HistoryList, { historyKey } from "./HistoryList";

const show = (ui) => render(<MemoryRouter>{ui}</MemoryRouter>);

describe("HistoryList", () => {
  it("names each kind of change", () => {
    expect(historyKey({ kind: "CAMPAIGN", action: "CREATED" })).toBe("SHCC_CS_HISTORY_CREATED");
    expect(historyKey({ kind: "CAMPAIGN", action: "OWNER_EMAILS_STOPPED" })).toBe("SHCC_CS_HISTORY_EMAILS_STOPPED");
    expect(historyKey({ kind: "CAMPAIGN", action: "SOMETHING" })).toBe("SHCC_CS_HISTORY_OTHER");
    expect(historyKey({ kind: "FLAG", toStatus: "OPEN" })).toBe("SHCC_CS_HISTORY_FLAG");
    expect(historyKey({ kind: "FLAG", toStatus: "RESOLVED" })).toBe("SHCC_CS_HISTORY_FLAG_CLOSED");
    expect(historyKey({ kind: "FLAG", toStatus: "ENDED" })).toBe("SHCC_CS_HISTORY_FLAG_CLOSED");
  });

  it("says so when there is no history", () => {
    show(<HistoryList items={[]} empty="Nothing yet" />);
    expect(screen.getByText("Nothing yet")).toBeInTheDocument();
  });

  it("lists the changes with the fields changed and the day, marks new ones and links to the country", () => {
    const items = [
      { kind: "CAMPAIGN", action: "UPDATED", changes: { startDate: {}, endDate: {} }, time: Date.UTC(2027, 0, 5, 12), campaign: { name: "Round 1", countryKey: "kenya" } },
      { kind: "FLAG", toStatus: "OPEN", campaign: { intervention: "Polio vaccination" } },
      { kind: "CAMPAIGN", action: "UPDATED", time: Date.UTC(2027, 0, 4, 12) },
    ];
    const { container } = show(<HistoryList items={items} withCampaign isNew={(h) => h.time === Date.UTC(2027, 0, 5, 12)} />);
    expect(screen.getAllByText(/^SHCC_CS_HISTORY_(UPDATED|FLAG)/)).toHaveLength(3);
    expect(screen.getAllByText("Round 1")).toHaveLength(2); // and in the View link, for screen readers
    expect(screen.getByText("Polio vaccination")).toBeInTheDocument();
    expect(screen.getAllByText("SHCC_CS_HISTORY_FIELDS")).toHaveLength(1);
    expect(container.querySelectorAll("em")).toHaveLength(2);
    expect(container.querySelectorAll(".is-flag")).toHaveLength(1);
    expect(container.querySelectorAll(".is-unread")).toHaveLength(1);
    expect(screen.getByText(/SHCC_CS_NEW_ITEM/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "SHCC_CS_VIEW Round 1" })).toHaveAttribute("href", "/country/kenya");
  });

  it("calls the fields what people know them by, once each, and leaves out codes", () => {
    const t = jest.spyOn(require("react-i18next"), "useTranslation").mockReturnValue({ t: (k, v) => (v?.fields ? `Changed: ${v.fields}` : k) });
    const changes = { campaignType: {}, projectType: {}, endDate: {}, reason: "x", seriesId: {} };
    show(<HistoryList items={[{ kind: "CAMPAIGN", action: "UPDATED", changes }]} />);
    expect(screen.getByText("Changed: SHCC_MY_FIELD_TYPE, SHCC_MY_FIELD_END")).toBeInTheDocument();
    t.mockRestore();
  });

  it("leaves out the campaign unless asked", () => {
    show(<HistoryList items={[{ kind: "CAMPAIGN", action: "CREATED", campaign: { name: "Round 1" } }]} />);
    expect(screen.queryByText("Round 1")).toBeNull();
  });
});
