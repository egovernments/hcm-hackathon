import { act, fireEvent, screen } from "@testing-library/react";
import ProfilePage from "./ProfilePage";
import { calendarApi } from "../../services/calendarApi";
import { loadDraft, saveDraft } from "./draftStore";
import { getToken, setToken } from "./session";
import { ME_KEY } from "./useConsole";
import { ME, renderAt } from "../../../tests/features/console/helpers";

jest.mock("../../services/calendarApi", () => ({ calendarApi: { setLogo: jest.fn() } }));

const FULL = { ...ME, organisationType: "NGO" };
const open = (me = FULL, profile = { name: "", language: "en", country: "KEN" }) =>
  renderAt(<ProfilePage />, { path: "/my/profile", context: { me, profile } });
const detail = (label) => screen.getByText(label).nextElementSibling;

/** Picks a file in the hidden logo input and lets FileReader finish. */
const pickLogo = async (file) => {
  const input = screen.getByLabelText("SHCC_CS_LOGO_FILE");
  await act(async () => {
    fireEvent.change(input, { target: { files: [file] } });
    await new Promise((r) => setTimeout(r, 20));
  });
};

describe("ProfilePage", () => {
  beforeEach(() => {
    window.localStorage.clear();
    setToken("tok");
    calendarApi.setLogo.mockReset();
  });

  it("shows the organisation, its type and the details given when joining", () => {
    open();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("SHCC_CS_NAV_PROFILE");
    expect(screen.getByRole("heading", { level: 2, name: "Helping Hands" })).toBeInTheDocument();
    expect(screen.getByText("HH")).toBeInTheDocument();
    expect(detail("SHCC_CS_FIELD_ORG_NAME")).toHaveTextContent("Helping Hands");
    expect(detail("SHCC_CS_FIELD_ORG_TYPE")).toHaveTextContent("SHCC_ORG_TYPE_NGO");
    expect(detail("SHCC_CS_FIELD_YOUR_NAME")).toHaveTextContent("Amina Okafor");
    expect(detail("SHCC_CS_FIELD_EMAIL")).toHaveTextContent("someone@example.org");
    expect(detail("SHCC_CS_FIELD_LANGUAGE")).toHaveTextContent("English");
    expect(detail("SHCC_CS_FIELD_COUNTRY")).toHaveTextContent("Kenya"); // kept in this browser
    expect(document.title).toBe("SHCC_CS_NAV_PROFILE · SHCC_APP_TITLE");
  });

  it("uses the name the partner chose, and says what was not given", () => {
    open({ ...ME, organisation: "", organisationType: null }, { name: "Mina", language: "en", country: "" });
    expect(detail("SHCC_CS_FIELD_YOUR_NAME")).toHaveTextContent("Mina");
    expect(detail("SHCC_CS_FIELD_ORG_TYPE")).toHaveTextContent("SHCC_CS_NOT_GIVEN");
    expect(detail("SHCC_CS_FIELD_COUNTRY")).toHaveTextContent("SHCC_CS_NOT_GIVEN");
    expect(screen.getByRole("heading", { level: 2, name: "SHCC_CS_MY_ORGANISATION" })).toBeInTheDocument();
  });

  it("waits for the partner", () => {
    open(null);
    expect(detail("SHCC_CS_FIELD_EMAIL")).toHaveTextContent("SHCC_CS_NOT_GIVEN");
  });

  it("saves a logo with the calendar service", async () => {
    const saved = { ...FULL, logoUrl: "/v1/partners/u1/logo?v=2" };
    calendarApi.setLogo.mockResolvedValue({ User: saved });
    const { queryClient } = open();
    expect(screen.getByRole("button", { name: "SHCC_CS_ADD_LOGO" })).toBeInTheDocument();
    expect(screen.getByLabelText("SHCC_CS_LOGO_FILE")).toHaveAccessibleDescription("SHCC_SU_LOGO_TYPES"); // the limit, up front
    await pickLogo(new File(["<svg/>"], "logo.svg", { type: "image/svg+xml" }));
    expect(calendarApi.setLogo).toHaveBeenCalledWith("tok", expect.stringMatching(/^data:image\/svg\+xml;base64,/));
    expect(queryClient.getQueryData(ME_KEY)).toEqual(saved);
    expect(screen.getByText("SHCC_CS_LOGO_SAVED")).toBeInTheDocument();
  });

  it("shows the service's reason when it refuses the logo, and its own words when the call fails", async () => {
    calendarApi.setLogo.mockRejectedValueOnce(Object.assign(new Error("The file is not the picture its type says"), { status: 400, code: "INVALID_LOGO" }));
    open();
    await pickLogo(new File(["x"], "logo.png", { type: "image/png" }));
    expect(screen.getByText("The file is not the picture its type says")).toBeInTheDocument();
    calendarApi.setLogo.mockRejectedValueOnce(Object.assign(new Error("down"), { status: 500 }));
    await pickLogo(new File(["x"], "logo.png", { type: "image/png" }));
    expect(screen.getByText("SHCC_CS_LOGO_FAILED")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "SHCC_CS_ADD_LOGO" })).toBeEnabled();
  });

  it("refuses a file over 512 KB without sending it", async () => {
    open();
    await pickLogo(new File([new Uint8Array(512 * 1024 + 1)], "logo.png", { type: "image/png" }));
    expect(screen.getByText("SHCC_CS_LOGO_TOO_BIG")).toBeInTheDocument();
    expect(calendarApi.setLogo).not.toHaveBeenCalled();
  });

  it("shows the logo and offers to change it", () => {
    open({ ...FULL, logoUrl: "/v1/partners/u1/logo?v=1" });
    expect(document.querySelector(".cs-avatar img")).toHaveAttribute("src", "/campaign-calendar/v1/partners/u1/logo?v=1");
    expect(screen.getByRole("button", { name: "SHCC_CS_CHANGE_LOGO" })).toBeInTheDocument();
  });

  it("refuses a file that is not an image", async () => {
    open();
    await pickLogo(new File(["x"], "notes.txt", { type: "text/plain" }));
    expect(calendarApi.setLogo).not.toHaveBeenCalled();
    expect(screen.getByText("SHCC_CS_LOGO_BAD")).toBeInTheDocument();
  });

  it("signs out, and leaves no started campaign behind", () => {
    saveDraft({ start: "2099-03-01" });
    open();
    fireEvent.click(screen.getByRole("button", { name: "SHCC_CS_SIGN_OUT" }));
    expect(getToken()).toBeNull();
    expect(loadDraft()).toBeNull();
  });
});
