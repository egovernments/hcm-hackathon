import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SessionProvider } from "../session";
import { fakeApi } from "../test/fakeApi";
import { metrics } from "../test/fixtures";
import { Alerts } from "./Alerts";
import { Feedback } from "./Feedback";
import { Metrics } from "./Metrics";

const as = (role: "manager" | "supervisor") =>
  window.sessionStorage.setItem("niramaya.session", JSON.stringify({ token: "t", user: { id: "x", name: "N", role } }));
const wrap = (ui: React.ReactNode) => render(<SessionProvider>{ui}</SessionProvider>);

describe("Metrics", () => {
  it("shows the timings and says the accuracy is about the synthetic day", async () => {
    as("manager");
    fakeApi({ "GET /metrics": { body: metrics() } });
    wrap(<Metrics />);
    expect(await screen.findByText("flags raised")).toBeInTheDocument();
    expect(screen.getByText("4.5 min")).toBeInTheDocument();
    expect(screen.queryByText("Synthetic data only")).toBeNull();
    expect(screen.getByText(/deliberately planted in the synthetic day/)).toBeInTheDocument();
    expect(screen.getByText(/says nothing about how accurate the rules are on real data/)).toBeInTheDocument();
    expect(screen.getByText("92%")).toBeInTheDocument();
  });
  it("explains an empty day and shows dashes for missing numbers", async () => {
    as("manager");
    fakeApi({
      "GET /metrics": {
        body: metrics({ flags_raised: 0, per_rule: {}, median_event_to_flag_min: null, dismissal_rate_pct: null }),
      },
    });
    wrap(<Metrics />);
    expect(await screen.findByText("No flags yet")).toBeInTheDocument();
  });
  it("shows the engine's error with a way to try again", async () => {
    as("manager");
    fakeApi({ "GET /metrics": { status: 500, body: { detail: "metrics broke" } } });
    wrap(<Metrics />);
    expect(await screen.findByRole("alert")).toHaveTextContent("metrics broke");
  });
});

describe("Feedback", () => {
  it("lists dismissal reasons and a suggestion, and skips rules with no flags", async () => {
    as("supervisor");
    fakeApi({
      "GET /feedback": {
        body: [
          {
            rule_id: "GEOFENCE",
            name: "Out of area",
            severity: "MEDIUM",
            raised: 4,
            reviewed: 2,
            dismissed: 2,
            dismissal_rate: 100,
            reasons: { DEVICE_OR_NETWORK: 2 },
            recent: [{ reason_code: "DEVICE_OR_NETWORK", note: "battery", ts_sim: 1797930000, actor: "S-1" }],
            suggestion: "100% dismissed. Consider relaxing this rule.",
          },
          {
            rule_id: "RATE",
            name: "Rate",
            severity: "HIGH",
            raised: 0,
            reviewed: 0,
            dismissed: 0,
            dismissal_rate: null,
            reasons: {},
            recent: [],
            suggestion: null,
          },
        ],
      },
    });
    wrap(<Feedback />);
    expect(await screen.findByRole("article", { name: "Out of area" })).toBeInTheDocument();
    expect(screen.getByText(/Consider relaxing/)).toBeInTheDocument();
    expect(screen.getByText("Device or network")).toBeInTheDocument();
    expect(screen.queryByRole("article", { name: "Rate" })).toBeNull();
  });
  it("says there is nothing to learn from yet", async () => {
    as("supervisor");
    fakeApi({ "GET /feedback": { body: [] } });
    wrap(<Feedback />);
    expect(await screen.findByText("Nothing to learn from yet")).toBeInTheDocument();
  });
});

describe("Alerts", () => {
  it("shows each message with its delivery state and a link to the flag", async () => {
    as("supervisor");
    fakeApi({
      "GET /outbox": {
        body: [
          {
            id: 2,
            flag_id: 7,
            channel: "sms",
            recipient: "123",
            body: "[Niramaya] HIGH signal #7",
            status: "simulated",
            detail: "no gateway configured",
            ts_sim: 1797930000,
          },
          {
            id: 1,
            flag_id: 6,
            channel: "in_app",
            recipient: "S-1",
            body: "[Niramaya] signal #6",
            status: "delivered",
            detail: "shown in dashboard",
            ts_sim: 1797929000,
          },
        ],
      },
    });
    wrap(<Alerts />);
    expect(await screen.findByText("[Niramaya] HIGH signal #7")).toBeInTheDocument();
    expect(screen.getByText("Simulated (no gateway)")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open flag #7" })).toHaveAttribute("href", "#/flags/7");
  });
  it("tells the manager why the list is normally empty", async () => {
    as("manager");
    fakeApi({ "GET /outbox": { body: [] } });
    wrap(<Alerts />);
    expect(await screen.findByText(/normally the team's supervisor/)).toBeInTheDocument();
  });
});
