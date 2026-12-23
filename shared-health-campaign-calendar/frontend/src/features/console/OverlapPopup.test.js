import { fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import OverlapPopup, { headingOf, placeName } from "./OverlapPopup";
import { typeOf } from "./addCampaign";
import { calendarApi } from "../../services/calendarApi";

jest.mock("../../services/calendarApi", () => ({
  calendarApi: { getCampaign: jest.fn() },
}));

const day = (d) => Date.UTC(2099, 2, d, 12);
const result = (over = {}) => ({
  clashId: "k1",
  matchScore: 70,
  sharedBoundaryCount: 2,
  sharedBoundaries: ["North", "South"],
  match: { sharedDays: 3, suggestion: ["Talk to the other team."] },
  otherCampaign: {
    id: "o1",
    campaignName: "Other round",
    projectType: "POLIO",
    organisationName: "Another Org",
    status: "CONFIRMED",
    startDate: day(3),
    endDate: day(8),
  },
  ...over,
});
const MINE = {
  name: "Polio",
  disease: "POLIO",
  type: "POLIO",
  start: "2099-03-01",
  end: "2099-03-05",
  boundaries: 4,
  country: "Nigeria",
};
const onEdit = jest.fn();
const onPublish = jest.fn();
const onSend = jest.fn();
const open = (results, mine = MINE) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <OverlapPopup
        results={results}
        mine={mine}
        onEdit={onEdit}
        onPublish={onPublish}
        onSend={onSend}
      />
    </QueryClientProvider>,
  );
const bodyRows = () =>
  within(screen.getByRole("table")).getAllByRole("row").slice(1);

describe("headingOf", () => {
  it("says a campaign may already be there from 95%, else how many run at the same time", () => {
    expect(headingOf([result({ matchScore: 96 })])).toEqual([
      "SHCC_AC_OV_TITLE_TWICE",
    ]);
    expect(headingOf([result(), result()])).toEqual([
      "SHCC_AC_OV_TITLE_SEVERAL",
      { count: 2 },
    ]);
    expect(headingOf([result()])).toEqual(["SHCC_AC_OV_TITLE_SINGLE"]);
  });
});

describe("OverlapPopup", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    calendarApi.getCampaign.mockRejectedValue(new Error("offline"));
  });

  it("knows an HCM campaign by the type the check gives it, not by HCM's own code", () => {
    open([result({ match: { sharedDays: 2, campaignTypes: { o1: "POLIO" } }, otherCampaign: { ...result().otherCampaign, projectType: "MR-DN" } })], { ...MINE, type: "POLIO" });
    expect(bodyRows()[0]).toHaveTextContent("SHCC_AC_OV_MATCH_TAG");
    expect(bodyRows()[1]).toHaveTextContent("SHCC_AC_OV_MATCH_TAG");
  });

  it("looks for free dates when asked, and uses the ones picked", async () => {
    const onDates = jest.fn();
    const free = { start: "2099-03-20", end: "2099-03-24" };
    render(<QueryClientProvider client={new QueryClient()}><OverlapPopup results={[result()]} mine={MINE} onEdit={onEdit} onPublish={onPublish} findDates={async () => ({ before: null, after: free })} onDates={onDates} /></QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: "SHCC_AC_OV_FREE_FIND" }));
    fireEvent.click(await screen.findByRole("button", { name: /20/ }));
    expect(onDates).toHaveBeenCalledWith(free);
  });

  it("says when the free dates could not be looked for, and lets the partner try again", async () => {
    const findDates = jest.fn().mockRejectedValueOnce(new Error("down")).mockResolvedValueOnce({ before: null, after: null });
    render(<QueryClientProvider client={new QueryClient()}><OverlapPopup results={[result()]} mine={MINE} onEdit={onEdit} onPublish={onPublish} findDates={findDates} onDates={jest.fn()} /></QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: "SHCC_AC_OV_FREE_FIND" }));
    expect(await screen.findByText("SHCC_AC_OV_FREE_FAILED")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "SHCC_AC_OV_FREE_FIND" }));
    expect(await screen.findByText("SHCC_AC_OV_FREE_NONE")).toBeInTheDocument();
  });

  it("compares the two campaigns side by side, with a result for each row", () => {
    open([result()]);
    const dialog = screen.getByRole("alertdialog", {
      name: "SHCC_AC_OV_TITLE_SINGLE",
    });
    expect(dialog).toHaveFocus();
    expect(
      within(dialog).getByText("SHCC_AC_OV_LEAD_SHARED"),
    ).toBeInTheDocument();
    expect(within(dialog).getByText("SHCC_AC_OV_MATCH")).toBeInTheDocument();
    expect(
      within(screen.getByRole("table"))
        .getAllByRole("columnheader")
        .map((h) => h.textContent),
    ).toEqual([
      "SHCC_AC_OV_DETAIL",
      "SHCC_AC_OV_YOURS",
      "SHCC_AC_OV_THEIRS",
      "SHCC_AC_OV_RESULT",
    ]);
    const rows = bodyRows();
    expect(rows.map((r) => r.querySelector("th").textContent)).toEqual([
      "SHCC_AC_OV_CAMPAIGN",
      "SHCC_AC_OV_DISEASE",
      "SHCC_AC_OV_DATES",
      "SHCC_AC_OV_BOUNDARIES",
    ]);
    // Same type and disease match; some days and some boundaries are the same.
    expect(rows.map((r) => r.className)).toEqual([
      "ma-r-same",
      "ma-r-same",
      "ma-r-part",
      "ma-r-part",
    ]);
    expect(
      within(rows[0]).getByText("SHCC_AC_OV_MATCH_TAG"),
    ).toBeInTheDocument();
    expect(
      within(rows[2]).getByText("SHCC_AC_OV_DAYS_SAME_MANY"),
    ).toBeInTheDocument();
    expect(
      within(rows[3]).getByText("SHCC_AC_N_BOUNDARIES_MANY"),
    ).toBeInTheDocument();
    expect(
      within(rows[3]).getByText("SHCC_AC_OV_BOUNDARIES_SAME_MANY"),
    ).toBeInTheDocument();
    expect(within(dialog).getByText("SHCC_AC_OV_TODO")).toBeInTheDocument();
    expect(
      within(dialog).getByText("Talk to the other team."),
    ).toBeInTheDocument();
  });

  it("leaves out the match and suggestions when no boundary is shared", () => {
    open([
      result({
        sharedBoundaryCount: 0,
        sharedBoundaries: [],
        match: { sharedAreas: 0, suggestion: ["x"] },
      }),
    ]);
    expect(screen.getByText("SHCC_AC_OV_LEAD")).toBeInTheDocument();
    expect(screen.queryByText("SHCC_AC_OV_MATCH")).toBeNull();
    expect(screen.queryByText("SHCC_AC_OV_TODO")).toBeNull();
    expect(screen.getByText("SHCC_AC_OV_NONE_IN_COMMON")).toBeInTheDocument();
    expect(bodyRows()[3]).toHaveClass("ma-r-diff");
    expect(
      within(bodyRows()[3]).getByText("SHCC_AC_OV_DIFFERENT_TAG"),
    ).toBeInTheDocument();
  });

  it("asks the partner to check with the other team when it may be the same campaign", () => {
    open([result({ matchScore: 97 })]);
    expect(
      screen.getByRole("alertdialog", { name: "SHCC_AC_OV_TITLE_TWICE" }),
    ).toBeInTheDocument();
    expect(screen.getByText("SHCC_AC_OV_LEAD_TWICE")).toBeInTheDocument();
    expect(screen.getByText("SHCC_AC_OV_TWICE_CHECK")).toBeInTheDocument();
    expect(screen.getByText("SHCC_AC_OV_TWICE_BACK")).toBeInTheDocument();
  });

  it("switches between several campaigns", () => {
    open([
      result(),
      result({
        clashId: "k2",
        otherCampaign: {
          id: "o2",
          projectType: "SMC",
          organisationName: "Third Org",
        },
      }),
    ]);
    expect(
      screen.getByRole("alertdialog", { name: "SHCC_AC_OV_TITLE_SEVERAL" }),
    ).toBeInTheDocument();
    const pick = screen.getByRole("group", { name: "SHCC_AC_OV_PICK" });
    const [first, second] = within(pick).getAllByRole("radio");
    expect(first).toBeChecked();
    fireEvent.click(second);
    expect(second).toBeChecked();
    // The table now shows the second campaign: another type, so the Campaign row differs.
    expect(bodyRows()[0]).toHaveTextContent(typeOf("SMC").name);
    expect(bodyRows()[0]).toHaveClass("ma-r-diff");
  });

  it("shows the other campaign in a popup of its own, where you can still add yours", () => {
    open([result()]);
    fireEvent.click(
      screen.getByRole("button", { name: "SHCC_AC_OV_VIEW_THEIRS" }),
    );
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    // DIGIT's PopUp has no dialog role of its own (the stand-in does): our content carries it.
    const side = screen
      .getAllByRole("dialog", { name: "SHCC_AC_OV_THEIR_CAMPAIGN" })
      .find((el) => el.classList.contains("ma"));
    expect(side).toBeTruthy();
    expect(within(side).getByText("Another Org")).toBeInTheDocument();
    expect(screen.getByText(/^SHCC_AC_N_BOUNDARIES_/)).toBeInTheDocument();
    expect(screen.getByText("SHCC_AC_STAGE_CONFIRMED")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "SHCC_AC_OV_VIEW_THEIRS" }),
    ).toBeNull();
    // Its owner gave no email (contactable is not set): no message step, and it says so.
    expect(screen.queryByRole("button", { name: "SHCC_AC_MSG_OPEN" })).toBeNull();
    expect(screen.getByText("SHCC_AC_MSG_NO_CONTACT")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "SHCC_AC_ADD_ANYWAY" }));
    expect(onPublish).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "close" }));
    expect(onEdit).toHaveBeenCalledTimes(1);
  });

  it("adds the other organisation's logo and every boundary once its details load", async () => {
    calendarApi.getCampaign.mockResolvedValue({
      areas: ["nigeria", "nigeria/kano", ...Array.from({ length: 14 }, (_, i) => `nigeria/kano/place ${i + 1}`)],
      Campaign: {
        id: "o1",
        status: "CONFIRMED",
        startDate: day(3),
        endDate: day(8),
        organisationName: "Another Org",
        organisationLogoUrl: "/v1/partners/p1/logo",
      },
    });
    open([result({ sharedBoundaries: ["nigeria/kano/place 1"] })]);
    expect(calendarApi.getCampaign).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "SHCC_AC_OV_VIEW_THEIRS" }));
    const all = await screen.findByText(/^Place 1, Place 2, .*Place 12 SHCC_PLUS_MORE$/);
    expect(all).not.toHaveTextContent("Place 13");
    expect(calendarApi.getCampaign).toHaveBeenCalledWith("o1");
    expect(document.querySelector(".ma-them-head img").getAttribute("src")).toContain("/v1/partners/p1/logo");
    // The boundaries in common are a number, as in the design.
    expect(screen.getByText(/^SHCC_AC_N_BOUNDARIES_/)).toBeInTheDocument();
  });

  it("has nobody to write to about the partner's own campaign", () => {
    const r = result();
    open([{ ...r, otherCampaign: { ...r.otherCampaign, contactable: false, yours: true } }]);
    fireEvent.click(screen.getByRole("button", { name: "SHCC_AC_OV_VIEW_THEIRS" }));
    expect(screen.queryByRole("button", { name: "SHCC_AC_MSG_OPEN" })).toBeNull();
    expect(screen.getByText("SHCC_AC_MSG_YOURS")).toBeInTheDocument();
  });

  describe("Send a Message", () => {
    const press = (name) => fireEvent.click(screen.getByRole("button", { name }));
    const openMessage = () => {
      const r = result({ strength: "STRONG" });
      r.match = { ...r.match, sameType: true, shares: { o1: { daysOverlapPct: 60, areasSharedPct: 40 } } };
      open([{ ...r, otherCampaign: { ...r.otherCampaign, contactable: true } }]);
      press("SHCC_AC_OV_VIEW_THEIRS");
      press("SHCC_AC_MSG_OPEN");
    };

    it("sends only after both are agreed to, then offers to add the campaign", async () => {
      onSend.mockResolvedValue({ status: "QUEUED" });
      openMessage();
      expect(screen.getByText("SHCC_AC_MSG_STRONG")).toBeInTheDocument();
      expect(screen.getByText("SHCC_AC_MSG_DAYS")).toBeInTheDocument();
      expect(screen.getByText("SHCC_AC_MSG_TYPE_SAME")).toBeInTheDocument();
      const [campaign, contact] = screen.getAllByRole("checkbox");
      expect(campaign).not.toBeChecked();
      expect(screen.getByRole("button", { name: "SHCC_AC_MSG_SEND" })).toBeDisabled();
      fireEvent.click(campaign);
      expect(screen.getByRole("button", { name: "SHCC_AC_MSG_SEND" })).toBeDisabled();
      fireEvent.click(contact);
      fireEvent.change(screen.getByRole("textbox"), { target: { value: " Share teams? " } });
      press("SHCC_AC_MSG_SEND");
      expect(await screen.findByText("SHCC_AC_MSG_SENT_TITLE")).toBeInTheDocument();
      expect(onSend).toHaveBeenCalledWith({ otherCampaignId: "o1", note: "Share teams?", shareCampaign: true, shareContact: true });
      press("SHCC_AC_MSG_ADD_MINE");
      expect(onPublish).toHaveBeenCalledTimes(1);
    });

    it("says a campaign pulled in from a platform is that platform's, and the message is for who added it", () => {
      const r = result();
      open([{ ...r, otherCampaign: { ...r.otherCampaign, organisationName: "DHIS2", sourceSystem: "DHIS2", contactable: true } }]);
      press("SHCC_AC_OV_VIEW_THEIRS");
      expect(screen.getAllByText("DHIS2").length).toBeGreaterThan(0);
      press("SHCC_AC_MSG_OPEN");
      expect(screen.queryByText("DHIS2")).toBeNull();
    });

    it("keeps what was written when it could not be sent, and says why", async () => {
      onSend.mockRejectedValue(Object.assign(new Error("x"), { code: "ALREADY_MESSAGED" }));
      openMessage();
      screen.getAllByRole("checkbox").forEach((c) => fireEvent.click(c));
      fireEvent.change(screen.getByRole("textbox"), { target: { value: "Hello" } });
      press("SHCC_AC_MSG_SEND");
      expect(await screen.findByText("SHCC_AC_MSG_ERR_ALREADY")).toBeInTheDocument();
      expect(screen.getByRole("textbox")).toHaveValue("Hello");
      press("SHCC_AC_MSG_CANCEL");
      expect(screen.getByRole("button", { name: "SHCC_AC_MSG_OPEN" })).toBeInTheDocument();
    });
  });

  it("names a boundary from its key and leaves codes alone", () => {
    expect(placeName("sierra leone/eastern province/kailahun")).toBe("Kailahun");
    expect(placeName("NG_KN_01")).toBe("NG_KN_01");
  });

  it("closes to go back and edit, or adds the campaign anyway", () => {
    open([result()]);
    fireEvent.click(screen.getByRole("button", { name: "SHCC_AC_OV_CLOSE" }));
    expect(onEdit).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "SHCC_AC_ADD_ANYWAY" }));
    expect(onPublish).toHaveBeenCalledTimes(1);
  });
});
