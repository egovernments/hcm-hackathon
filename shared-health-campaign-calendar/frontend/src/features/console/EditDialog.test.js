import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import EditDialog from "./EditDialog";
import { calendarApi } from "../../services/calendarApi";
import { mine } from "../../../tests/features/console/helpers";

jest.mock("../../services/calendarApi", () => ({
  calendarApi: { getCampaign: jest.fn(), getCampaignTypes: jest.fn(), listAreas: jest.fn() },
}));

const stored = {
  Campaign: {
    id: "c1",
    externalId: "ext-1",
    sourceSystem: "MANUAL",
    campaignName: "Polio round 1",
    projectType: "Polio",
    campaignType: "POLIO",
    country: "nigeria",
    status: "PLANNED",
    stage: "PLANNED",
    startDate: Date.UTC(2027, 0, 10, 12),
    endDate: Date.UTC(2027, 0, 14, 12),
  },
  areas: ["nigeria", "nigeria/kano"],
};

const open = (props = {}) => {
  const onCancel = jest.fn();
  const onSave = jest.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <EditDialog c={mine({ id: "c1" })} onCancel={onCancel} onSave={onSave} {...props} />
    </QueryClientProvider>,
  );
  return { onCancel, onSave };
};

describe("EditDialog", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    calendarApi.getCampaign.mockResolvedValue(stored);
    calendarApi.getCampaignTypes.mockResolvedValue({
      CampaignTypes: [
        { code: "POLIO", name: "Polio vaccination" },
        { code: "SMC", name: "Seasonal malaria chemoprevention" },
      ],
    });
    calendarApi.listAreas.mockResolvedValue({ Areas: [{ key: "ghana", name: "Ghana", path: ["Ghana"] }] });
  });

  it("loads the stored campaign into the form", async () => {
    open();
    expect(screen.getByRole("dialog", { name: "SHCC_MY_EDIT_TITLE" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("SHCC_MY_EDIT_LOADING");
    const name = await screen.findByLabelText("SHCC_MY_FIELD_NAME");
    expect(calendarApi.getCampaign).toHaveBeenCalledWith("c1");
    expect(name).toHaveValue("Polio round 1");
    expect(name).toHaveFocus();
    expect(screen.getByLabelText("SHCC_MY_FIELD_START")).toHaveValue("2027-01-10");
    expect(screen.getByLabelText("SHCC_MY_FIELD_END")).toHaveValue("2027-01-14");
    expect(screen.getByLabelText("SHCC_MY_FIELD_PLACES")).toHaveValue("Kano");
    // The stored country is offered even when the area list does not have it.
    expect(await screen.findByRole("option", { name: "Ghana" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "SHCC_MY_FIELD_COUNTRY" })).toHaveDisplayValue("Nigeria");
    expect(screen.getByRole("combobox", { name: "SHCC_MY_FIELD_TYPE" })).toHaveDisplayValue("Polio vaccination");
  });

  it("saves the changes as the whole campaign", async () => {
    const { onSave } = open();
    fireEvent.change(await screen.findByLabelText("SHCC_MY_FIELD_NAME"), { target: { value: "Polio round 2 " } });
    await screen.findByRole("option", { name: "Seasonal malaria chemoprevention" });
    fireEvent.change(screen.getByRole("combobox", { name: "SHCC_MY_FIELD_TYPE" }), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "SHCC_MY_SAVE" }));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ id: "ext-1", sourceSystem: "MANUAL", campaignName: "Polio round 2", projectType: "SMC", areas: [{ path: ["Nigeria", "Kano"] }] }),
      "Polio round 2",
    );
  });

  it("names a new country as the area list does", async () => {
    const { onSave } = open();
    await screen.findByRole("option", { name: "Ghana" });
    fireEvent.change(screen.getByRole("combobox", { name: "SHCC_MY_FIELD_COUNTRY" }), { target: { value: "0" } });
    fireEvent.change(screen.getByLabelText("SHCC_MY_FIELD_PLACES"), { target: { value: "" } });
    fireEvent.submit(screen.getByLabelText("SHCC_MY_FIELD_NAME").closest("form"));
    expect(onSave.mock.calls[0][0].areas).toEqual([{ path: ["Ghana"] }]);
  });

  it("checks the fields before saving", async () => {
    const { onSave } = open();
    fireEvent.change(await screen.findByLabelText("SHCC_MY_FIELD_END"), { target: { value: "2027-01-01" } });
    fireEvent.click(screen.getByRole("button", { name: "SHCC_MY_SAVE" }));
    expect(screen.getByRole("alert")).toHaveTextContent("SHCC_MY_ERR_END");
    expect(screen.getByLabelText("SHCC_MY_FIELD_END")).toHaveFocus();
    fireEvent.change(screen.getByLabelText("SHCC_MY_FIELD_NAME"), { target: { value: " " } });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "SHCC_MY_SAVE" }));
    expect(screen.getByRole("alert")).toHaveTextContent("SHCC_MY_ERR_FIELDS");
    expect(screen.getByLabelText("SHCC_MY_FIELD_NAME")).toHaveFocus();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("just closes when nothing changed", async () => {
    const { onCancel, onSave } = open();
    await screen.findByLabelText("SHCC_MY_FIELD_NAME");
    fireEvent.click(screen.getByRole("button", { name: "SHCC_MY_SAVE" }));
    expect(onSave).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalled();
  });

  it("shows the service's error and cannot be sent twice", async () => {
    open({ busy: true, error: "Name already taken" });
    expect(await screen.findByRole("alert")).toHaveTextContent("Name already taken");
    expect(screen.getByRole("button", { name: "SHCC_MY_SAVING" })).toBeDisabled();
  });

  it("says when the campaign cannot be read", async () => {
    calendarApi.getCampaign.mockRejectedValue(new Error("down"));
    const { onCancel } = open();
    expect(await screen.findByRole("alert")).toHaveTextContent("SHCC_MY_EDIT_LOAD_FAILED");
    fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true }));
    fireEvent.click(screen.getByRole("button", { name: "SHCC_MY_CLOSE" }));
    expect(onCancel).toHaveBeenCalledTimes(2);
  });
});
