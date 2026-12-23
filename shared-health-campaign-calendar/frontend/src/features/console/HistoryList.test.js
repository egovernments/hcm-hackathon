import { render, screen } from "@testing-library/react";
import HistoryList, { historyKey } from "./HistoryList";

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
    render(<HistoryList items={[]} empty="Nothing yet" />);
    expect(screen.getByText("Nothing yet")).toBeInTheDocument();
  });

  it("lists the changes, with the fields changed and the day", () => {
    const items = [
      { kind: "CAMPAIGN", action: "UPDATED", changes: { startDate: {}, endDate: {} }, time: Date.UTC(2027, 0, 5, 12), campaign: { name: "Round 1" } },
      { kind: "FLAG", toStatus: "OPEN", campaign: { intervention: "Polio vaccination" } },
      { kind: "CAMPAIGN", action: "UPDATED", time: Date.UTC(2027, 0, 4, 12) },
    ];
    const { container } = render(<HistoryList items={items} withCampaign />);
    expect(screen.getAllByText(/^SHCC_CS_HISTORY_(UPDATED|FLAG)$/)).toHaveLength(3);
    expect(screen.getByText("Round 1")).toBeInTheDocument();
    expect(screen.getByText("Polio vaccination")).toBeInTheDocument();
    expect(screen.getAllByText("SHCC_CS_HISTORY_FIELDS")).toHaveLength(1);
    expect(container.querySelectorAll("em")).toHaveLength(2);
    expect(container.querySelectorAll(".is-flag")).toHaveLength(1);
  });

  it("leaves out the campaign unless asked", () => {
    render(<HistoryList items={[{ kind: "CAMPAIGN", action: "CREATED", campaign: { name: "Round 1" } }]} />);
    expect(screen.queryByText("Round 1")).toBeNull();
  });
});
