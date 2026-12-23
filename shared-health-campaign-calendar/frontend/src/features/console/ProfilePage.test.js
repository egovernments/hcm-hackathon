import { act, fireEvent, screen } from "@testing-library/react";
import ProfilePage from "./ProfilePage";
import { getToken, setToken } from "./session";
import { ME_KEY } from "./useConsole";
import { calendarApi } from "../../services/calendarApi";
import { ME, renderAt } from "../../../tests/features/console/helpers";

jest.mock("../../services/calendarApi", () => ({ calendarApi: { setOrganisation: jest.fn() } }));

const open = (me = ME) => renderAt(<ProfilePage />, { path: "/my/profile", context: { me } });
const orgInput = () => screen.getByLabelText("SHCC_CS_FIELD_ORGANISATION");
const save = () => act(async () => fireEvent.click(screen.getByRole("button", { name: "SHCC_CS_SAVE" })));

describe("ProfilePage", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    setToken("tok");
  });

  it("shows the partner's name, email and organisation", () => {
    open();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("SHCC_CS_NAV_PROFILE");
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("Amina Okafor");
    expect(screen.getByText("someone@example.org")).toBeInTheDocument();
    expect(orgInput()).toHaveValue("Helping Hands");
    expect(document.title).toBe("SHCC_CS_NAV_PROFILE · SHCC_APP_TITLE");
  });

  it("waits for the partner", () => {
    open(null);
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("SHCC_CS_LOADING");
    expect(screen.getByText("—")).toBeInTheDocument();
    expect(orgInput()).toHaveValue("");
  });

  it("needs an organisation", async () => {
    open({ ...ME, organisation: null });
    await save();
    expect(screen.getByRole("alert")).toHaveTextContent("SHCC_CS_ORG_REQUIRED");
    expect(orgInput()).toHaveAttribute("aria-invalid", "true");
    expect(calendarApi.setOrganisation).not.toHaveBeenCalled();
  });

  it("saves the organisation", async () => {
    calendarApi.setOrganisation.mockResolvedValue({ User: { ...ME, organisation: "UNICEF" } });
    const { queryClient } = open();
    fireEvent.change(orgInput(), { target: { value: " UNICEF " } });
    await save();
    expect(calendarApi.setOrganisation).toHaveBeenCalledWith("tok", "UNICEF");
    expect(screen.getByRole("status")).toHaveTextContent("SHCC_CS_ORG_SAVED");
    expect(queryClient.getQueryData(ME_KEY).organisation).toBe("UNICEF");
  });

  it("keeps the new organisation when the service sends no user back", async () => {
    calendarApi.setOrganisation.mockResolvedValue({});
    const { queryClient } = open();
    fireEvent.change(orgInput(), { target: { value: "UNICEF" } });
    await save();
    expect(queryClient.getQueryData(ME_KEY)).toEqual({ ...ME, organisation: "UNICEF" });
  });

  it("says when saving failed", async () => {
    calendarApi.setOrganisation.mockRejectedValue(new Error("down"));
    open();
    await save();
    expect(screen.getByRole("alert")).toHaveTextContent("SHCC_CS_ORG_FAILED");
  });

  it("signs out", () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: "SHCC_CS_SIGN_OUT" }));
    expect(getToken()).toBeNull();
  });
});
