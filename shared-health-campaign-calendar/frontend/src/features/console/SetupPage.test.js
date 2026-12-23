import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import SetupPage, { capFirst, checkSetupStep } from "./SetupPage";
import { loadProfile, saveProfile } from "./profileStore";
import { getToken, setToken } from "./session";
import { ME_KEY } from "./useConsole";
import { calendarApi } from "../../services/calendarApi";
import { setLanguage } from "../../localization/language";
import { renderAt } from "../../../tests/features/console/helpers";

jest.mock("../../services/calendarApi", () => ({ calendarApi: { getMe: jest.fn(), updateMe: jest.fn() } }));
jest.mock("../../localization/language", () => ({
  ...jest.requireActual("../../localization/language"),
  setLanguage: jest.fn(() => Promise.resolve()),
}));

const NEW = { id: "u1", email: "someone@example.org", name: "amina Okafor", organisation: "" };

const open = async (me = NEW) => {
  setToken("tok");
  calendarApi.getMe.mockResolvedValue({ User: me });
  const utils = renderAt(<SetupPage />, { path: "/welcome" });
  return utils;
};
const press = (name) => fireEvent.click(screen.getByRole("button", { name }));
const heading = () => screen.getByRole("heading", { level: 1 });

describe("SetupPage", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    window.localStorage.clear();
  });

  it("switches the whole site to the language picked, at once", async () => {
    calendarApi.updateMe.mockResolvedValue({ User: { ...NEW, organisation: "Helping Hands", organisationType: "NGO" } });
    await open();
    const language = await screen.findByRole("combobox", { name: "SHCC_SU_LANGUAGE" });
    fireEvent.change(language, { target: { value: "1" } });
    expect(setLanguage).toHaveBeenCalledWith("fr");
    expect(language).toHaveDisplayValue("Français (French)");
  });

  it("sends anyone not signed in to the sign-in page", () => {
    renderAt(<SetupPage />, { path: "/welcome" });
    expect(screen.getByTestId("where")).toHaveTextContent("/sign-in");
  });

  it("sends a partner who has already set up to Home", async () => {
    await open({ ...NEW, organisation: "Helping Hands" });
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("/my"));
  });

  it("asks five questions after Google's sign-in, checks each one, then saves and opens Add Campaign", async () => {
    calendarApi.updateMe.mockResolvedValue({ User: { ...NEW, organisation: "Helping Hands", organisationType: "NGO" } });
    const { queryClient } = await open();

    // Step 2 of 6 (Google's sign-in was step 1). Language: only the languages the site has messages for.
    expect(await screen.findByRole("heading", { level: 1, name: "SHCC_SU_LANGUAGE_TITLE" })).toHaveFocus();
    expect(screen.getByText("SHCC_SU_STEP_OF")).toBeInTheDocument();
    expect(document.querySelectorAll(".sf-bar span")).toHaveLength(6);
    expect(document.querySelectorAll(".sf-bar span.is-on")).toHaveLength(2);
    const language = screen.getByRole("combobox", { name: "SHCC_SU_LANGUAGE" });
    expect(language).toHaveDisplayValue("English");
    // The placeholder, then the site's languages, each in its own words.
    expect([...language.querySelectorAll("option")].map((o) => o.textContent)).toEqual(["", "English", "Français (French)", "Português (Portuguese)", "Kiswahili (Swahili)"]);
    press("SHCC_SU_CONTINUE");

    // 3. Name: filled in from Google, first letter capitalised; required.
    expect(heading()).toHaveTextContent("SHCC_SU_NAME_TITLE");
    const name = screen.getByRole("textbox", { name: "SHCC_SU_NAME" });
    expect(name).toHaveValue("Amina Okafor");
    fireEvent.change(name, { target: { value: "" } });
    press("SHCC_SU_CONTINUE");
    expect(screen.getByText("SHCC_SU_NAME_REQUIRED")).toBeInTheDocument();
    expect(name).toHaveFocus();
    fireEvent.change(name, { target: { value: "mina" } });
    expect(name).toHaveValue("Mina");
    expect(screen.queryByText("SHCC_SU_NAME_REQUIRED")).not.toBeInTheDocument();
    press("SHCC_SU_CONTINUE");

    // 4. Organisation: name and type are both needed.
    expect(heading()).toHaveTextContent("SHCC_SU_ORG_TITLE");
    press("SHCC_SU_CONTINUE");
    expect(screen.getByText("SHCC_SU_ORG_NAME_REQUIRED")).toBeInTheDocument();
    expect(screen.getByText("SHCC_SU_ORG_TYPE_REQUIRED")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "SHCC_SU_ORG_NAME" })).toHaveFocus();
    fireEvent.change(screen.getByRole("textbox", { name: "SHCC_SU_ORG_NAME" }), { target: { value: "helping Hands" } });
    const type = screen.getByRole("combobox", { name: "SHCC_SU_ORG_TYPE" });
    fireEvent.change(type, { target: { value: "0" } }); // the first type: NGO, shown by its message
    expect(type).toHaveDisplayValue("SHCC_ORG_TYPE_NGO");
    press("SHCC_SU_CONTINUE");

    // 5. Country: one, required; the picture names it.
    expect(heading()).toHaveTextContent("SHCC_SU_COUNTRY_TITLE");
    press("SHCC_SU_CONTINUE");
    expect(screen.getByText("SHCC_SU_COUNTRY_REQUIRED")).toBeInTheDocument();
    expect(calendarApi.updateMe).not.toHaveBeenCalled();
    const country = screen.getByRole("combobox", { name: "SHCC_SU_COUNTRY" });
    const kenya = [...country.querySelectorAll("option")].find((o) => o.textContent === "Kenya");
    fireEvent.change(country, { target: { value: kenya.value } });
    expect(screen.queryByText("SHCC_SU_COUNTRY_REQUIRED")).not.toBeInTheDocument();
    expect(document.querySelector(".sf-art")).toHaveTextContent("Kenya");
    press("SHCC_SU_CONTINUE");

    // 6. Logo: optional and last. A wrong file type is refused; a PNG shows as a preview.
    expect(heading()).toHaveTextContent("SHCC_SU_LOGO_TITLE");
    expect(screen.getByText("SHCC_SU_STEP_OF_OPTIONAL")).toBeInTheDocument();
    const file = screen.getByLabelText("SHCC_SU_LOGO");
    fireEvent.change(file, { target: { files: [new File(["x"], "logo.gif", { type: "image/gif" })] } });
    expect(screen.getByText("SHCC_SU_LOGO_WRONG_TYPE")).toBeInTheDocument();
    fireEvent.change(file, { target: { files: [new File(["png"], "logo.png", { type: "image/png" })] } });
    await waitFor(() => expect(document.querySelector(".sf-logo-box img")).toHaveAttribute("src", expect.stringMatching(/^data:image\/png/)));
    expect(screen.queryByText("SHCC_SU_LOGO_WRONG_TYPE")).not.toBeInTheDocument();
    expect(screen.getByText("SHCC_SU_LOGO_REPLACE")).toBeInTheDocument();
    await act(async () => press("SHCC_SU_FINISH"));

    // The service keeps the organisation, its type and its logo; this browser keeps the name, language and country.
    expect(calendarApi.updateMe).toHaveBeenCalledWith("tok", { organisation: "Helping Hands", organisationType: "NGO" });
    expect(loadProfile("u1")).toEqual({ name: "Mina", language: "en", country: "KEN", logo: "" });
    expect(calendarApi.updateMe).toHaveBeenCalledWith("tok", { logo: expect.stringMatching(/^data:image\/png/) });
    expect(queryClient.getQueryData(ME_KEY)).toMatchObject({ organisation: "Helping Hands" });
    expect(screen.getByTestId("where")).toHaveTextContent("/my/add");
  });

  it("goes back a step with Back, and back to sign-in from the first step", async () => {
    await open();
    await screen.findByRole("heading", { level: 1, name: "SHCC_SU_LANGUAGE_TITLE" });
    press("SHCC_SU_CONTINUE");
    expect(heading()).toHaveTextContent("SHCC_SU_NAME_TITLE");
    press("SHCC_BACK");
    expect(heading()).toHaveTextContent("SHCC_SU_LANGUAGE_TITLE");
    press("SHCC_BACK");
    expect(getToken()).toBeNull();
    expect(screen.getByTestId("where")).toHaveTextContent("/sign-in");
  });

  it("keeps answers given before, finishes with Skip for Now, and says when saving fails", async () => {
    saveProfile("u1", { name: "Mina", country: "TZA" });
    calendarApi.updateMe.mockRejectedValue(Object.assign(new Error("down"), { status: 500 }));
    await open({ ...NEW, organisation: " ", organisationType: "DONOR" });
    await screen.findByRole("heading", { level: 1, name: "SHCC_SU_LANGUAGE_TITLE" });
    press("SHCC_SU_CONTINUE");
    expect(screen.getByRole("textbox", { name: "SHCC_SU_NAME" })).toHaveValue("Mina");
    press("SHCC_SU_CONTINUE");
    fireEvent.change(screen.getByRole("textbox", { name: "SHCC_SU_ORG_NAME" }), { target: { value: "Helping Hands" } });
    expect(screen.getByRole("combobox", { name: "SHCC_SU_ORG_TYPE" })).toHaveDisplayValue("SHCC_ORG_TYPE_DONOR");
    press("SHCC_SU_CONTINUE");
    expect(screen.getByRole("combobox", { name: "SHCC_SU_COUNTRY" })).toHaveDisplayValue("Tanzania");
    press("SHCC_SU_CONTINUE");
    await act(async () => press("SHCC_SU_SKIP")); // no logo: Skip for Now finishes too
    expect(calendarApi.updateMe).toHaveBeenCalledWith("tok", { organisation: "Helping Hands", organisationType: "DONOR" });
    expect(screen.getByRole("alert")).toHaveTextContent("SHCC_SU_SAVE_FAILED");
    expect(screen.queryByTestId("where")).not.toBeInTheDocument();
  });

  it("checks each step and capitalises names", () => {
    expect(capFirst(" amina")).toBe(" Amina");
    const ok = { name: "A", organisation: "B", organisationType: "NGO", country: "KEN" };
    expect(checkSetupStep("language", { ...ok, name: "" })).toEqual({});
    expect(checkSetupStep("name", { ...ok, name: " " })).toEqual({ name: "SHCC_SU_NAME_REQUIRED" });
    expect(checkSetupStep("organisation", { ...ok, organisationType: "" })).toEqual({ organisationType: "SHCC_SU_ORG_TYPE_REQUIRED" });
    expect(checkSetupStep("country", { ...ok, country: "" })).toEqual({ country: "SHCC_SU_COUNTRY_REQUIRED" });
    expect(checkSetupStep("logo", ok)).toEqual({});
  });
});
