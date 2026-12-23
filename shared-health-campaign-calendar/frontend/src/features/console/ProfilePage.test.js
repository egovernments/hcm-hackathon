import { act, fireEvent, screen } from "@testing-library/react";
import ProfilePage from "./ProfilePage";
import { loadProfile } from "./profileStore";
import { getToken, setToken } from "./session";
import { ME_KEY } from "./useConsole";
import { calendarApi } from "../../services/calendarApi";
import { ME, renderAt } from "../../../tests/features/console/helpers";

const FULL = { ...ME, organisationType: "NGO" };
const open = (me = FULL, profile = { name: "", language: "en", country: "KEN", logo: "" }) =>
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
    open({ ...ME, organisation: "", organisationType: null }, { name: "Mina", language: "en", country: "", logo: "" });
    expect(detail("SHCC_CS_FIELD_YOUR_NAME")).toHaveTextContent("Mina");
    expect(detail("SHCC_CS_FIELD_ORG_TYPE")).toHaveTextContent("SHCC_CS_NOT_GIVEN");
    expect(detail("SHCC_CS_FIELD_COUNTRY")).toHaveTextContent("SHCC_CS_NOT_GIVEN");
    expect(screen.getByRole("heading", { level: 2, name: "SHCC_CS_MY_ORGANISATION" })).toBeInTheDocument();
  });

  it("waits for the partner", () => {
    open(null);
    expect(detail("SHCC_CS_FIELD_EMAIL")).toHaveTextContent("SHCC_CS_NOT_GIVEN");
  });

  it("sends the logo to the calendar service", async () => {
    const User = { ...FULL, logoUrl: "/v1/partners/u1/logo?v=1" };
    const send = jest.spyOn(calendarApi, "updateMe").mockResolvedValue({ User });
    const { queryClient } = open();
    expect(screen.getByRole("button", { name: "SHCC_CS_ADD_LOGO" })).toBeInTheDocument();
    await pickLogo(new File(["<svg/>"], "logo.svg", { type: "image/svg+xml" }));
    expect(send).toHaveBeenCalledWith("tok", { logo: expect.stringMatching(/^data:image\/svg\+xml/) });
    expect(queryClient.getQueryData(ME_KEY)).toEqual(User);
    expect(loadProfile(ME.id).logo).toBe("");
    expect(screen.getByText("SHCC_CS_LOGO_SAVED")).toBeInTheDocument();
  });

  it("says when the logo was not saved", async () => {
    const send = jest.spyOn(calendarApi, "updateMe").mockRejectedValue(new Error("down"));
    open();
    await pickLogo(new File(["<svg/>"], "logo.svg", { type: "image/svg+xml" }));
    expect(screen.getByText("SHCC_CS_LOGO_FAILED")).toBeInTheDocument();
    send.mockClear();
    await pickLogo(new File([new Uint8Array(512 * 1024 + 1)], "big.png", { type: "image/png" }));
    expect(send).not.toHaveBeenCalled();
    expect(screen.getByText("SHCC_CS_LOGO_TOO_BIG")).toBeInTheDocument();
  });

  it("shows the service's logo before the one kept in this browser", () => {
    open({ ...FULL, logoUrl: "/v1/partners/u1/logo?v=1" }, { name: "", language: "en", logo: "data:image/png;base64,AAAA" });
    expect(document.querySelector(".cs-avatar img").getAttribute("src")).toMatch(/\/v1\/partners\/u1\/logo\?v=1$/);
  });

  it("shows the logo and offers to change it", () => {
    open(FULL, { name: "", language: "en", logo: "data:image/png;base64,AAAA" });
    expect(document.querySelector(".cs-avatar img")).toHaveAttribute("src", "data:image/png;base64,AAAA");
    expect(screen.getByRole("button", { name: "SHCC_CS_CHANGE_LOGO" })).toBeInTheDocument();
  });

  it("refuses a file that is not an image", async () => {
    open();
    await pickLogo(new File(["x"], "notes.txt", { type: "text/plain" }));
    expect(loadProfile(ME.id).logo).toBe("");
    expect(screen.getByText("SHCC_CS_LOGO_BAD")).toBeInTheDocument();
  });

  it("signs out", () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: "SHCC_CS_SIGN_OUT" }));
    expect(getToken()).toBeNull();
  });
});
