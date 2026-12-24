import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { CampaignReview, ReviewState } from "../api/types";
import { fakeApi, type Handler } from "../test/fakeApi";
import { CampaignReviewPanel } from "./CampaignReview";

const review: CampaignReview = {
  attention: "HIGH",
  summary: { text: "Repeated records stand out.", cites: ["F2"] },
  actions: [{ kind: "Training", title: "Coach the district", how: "Start there.", why: "It may help.", cites: ["F3"] }],
  checks: [{ text: "Ask how records are sent.", cites: ["F2"] }],
  facts: [{ id: "F2", statement: "70251 flags" }],
  not_known: ["No one has reviewed these flags."],
};
const now = (over: Partial<ReviewState> = {}): ReviewState => ({
  available: true,
  reason: null,
  review: null,
  ...over,
});
const show = (get: Handler, ask: Handler = () => ({ status: 500 })) => {
  const api = fakeApi({ "GET /campaigns/c/review": get, "POST /campaigns/c/review": ask });
  render(<CampaignReviewPanel campaign="c" figures={1} />);
  return api;
};

describe("AI review of a campaign", () => {
  it("asks only on a click, then shows a labelled review with its facts", async () => {
    let made = false;
    const api = show(
      () => ({ body: now(made ? { review } : {}) }),
      () => {
        made = true;
        return { body: now({ review }) };
      },
    );
    const button = await screen.findByRole("button", { name: "Review this campaign with AI" });
    expect(api.count("POST /campaigns/c/review")).toBe(0);
    fireEvent.click(button);
    expect(await screen.findByText("Written with AI")).toBeInTheDocument();
    expect(screen.getByText("Needs attention now")).toBeInTheDocument();
    expect(screen.getByText("1. Coach the district")).toBeInTheDocument();
    expect(screen.getByText("70251 flags")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Review again with AI" })).toBeInTheDocument();
    expect(api.count("POST /campaigns/c/review")).toBe(1);
  });

  it("says that HCM data is not switched on and offers no button", async () => {
    show(() => ({ body: now({ available: false, reason: "ai_not_allowed_for_this_data" }) }));
    expect(await screen.findByText("AI review is not switched on for HCM data.")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows nothing at all when AI is off", async () => {
    const api = show(() => ({ body: now({ available: false, reason: "ai_off" }) }));
    await vi.waitFor(() => expect(api.calls).toHaveLength(1));
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByText(/AI/)).toBeNull();
  });

  it("keeps the earlier review and says why when a new one is refused", async () => {
    show(
      () => ({ body: now({ review }) }),
      () => ({ status: 503, body: { detail: "The AI answer did not pass the safety checks" } }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Review again with AI" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("did not pass the safety checks");
    expect(screen.getByText("1. Coach the district")).toBeInTheDocument();
  });
});
