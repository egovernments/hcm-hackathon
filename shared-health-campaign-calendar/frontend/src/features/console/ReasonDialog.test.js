import { fireEvent, render, screen } from "@testing-library/react";
import ReasonDialog, { WithName } from "./ReasonDialog";

const open = (props = {}) => {
  const onCancel = jest.fn();
  const onContinue = jest.fn();
  render(<ReasonDialog mode="edit" name="Polio round 1" onCancel={onCancel} onContinue={onContinue} {...props} />);
  return { onCancel, onContinue };
};

describe("ReasonDialog", () => {
  it("asks why a campaign is changed and needs an answer", () => {
    const { onContinue } = open();
    const dialog = screen.getByRole("dialog", { name: "SHCC_MY_WHY_EDIT" });
    expect(dialog).toHaveAttribute("open");
    expect(screen.getByRole("group", { name: "SHCC_MY_WHY_EDIT_LEGEND" })).toBeInTheDocument();
    expect(screen.getAllByRole("radio")).toHaveLength(3);
    expect(screen.getByRole("radio", { name: "SHCC_MY_REASON_TOGETHER" })).toHaveFocus();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "SHCC_MY_CONTINUE" }));
    expect(screen.getByRole("alert")).toHaveTextContent("SHCC_MY_ERR_REASON");
    expect(onContinue).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("radio", { name: "SHCC_MY_REASON_CHANGED" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "SHCC_MY_CONTINUE" }));
    expect(onContinue).toHaveBeenCalledWith("SHCC_MY_REASON_CHANGED");
  });

  it("asks one more question when the campaign is delivered together with another", () => {
    const { onContinue } = open();
    fireEvent.click(screen.getByRole("radio", { name: "SHCC_MY_REASON_TOGETHER" }));
    expect(screen.getByRole("group", { name: "SHCC_MY_FOUND_QUESTION" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "SHCC_MY_CONTINUE" }));
    expect(screen.getByRole("alert")).toHaveTextContent("SHCC_MY_ERR_FOUND");
    expect(onContinue).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("radio", { name: "SHCC_MY_YES" }));
    fireEvent.click(screen.getByRole("button", { name: "SHCC_MY_CONTINUE" }));
    // The test translator gives keys back, so the reason is the "found" sentence's key.
    expect(onContinue).toHaveBeenCalledWith("SHCC_MY_REASON_FOUND");
  });

  it("lets the partner not answer", () => {
    const { onContinue } = open();
    fireEvent.click(screen.getByRole("radio", { name: "SHCC_MY_REASON_NONE" }));
    expect(screen.queryByRole("group", { name: "SHCC_MY_FOUND_QUESTION" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "SHCC_MY_CONTINUE" }));
    expect(onContinue).toHaveBeenCalledWith("");
  });

  it("warns before a delete and shows the service's error", () => {
    open({ mode: "delete", error: "SHCC_MY_DELETE_FAILED" });
    expect(screen.getByRole("dialog", { name: "SHCC_MY_WHY_DELETE" })).toBeInTheDocument();
    const alerts = screen.getAllByRole("alert");
    expect(alerts[0]).toHaveTextContent("SHCC_MY_BEFORE_DELETE");
    expect(alerts[1]).toHaveTextContent("SHCC_MY_DELETE_FAILED");
    expect(screen.getByRole("button", { name: "SHCC_MY_DELETE_CAMPAIGN" })).toBeEnabled();
  });

  it("cannot be sent twice while deleting", () => {
    open({ mode: "delete", busy: true });
    expect(screen.getByRole("button", { name: "SHCC_MY_DELETING" })).toBeDisabled();
  });

  it("closes with Cancel, the close button and Escape", () => {
    const { onCancel } = open();
    fireEvent.click(screen.getByRole("button", { name: "SHCC_MY_CANCEL" }));
    fireEvent.click(screen.getByRole("button", { name: "SHCC_MY_CLOSE" }));
    fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true }));
    expect(onCancel).toHaveBeenCalledTimes(3);
  });
});

describe("WithName", () => {
  it("puts the name in bold where the language puts it", () => {
    const { container } = render(<WithName text={"Follow \u0000 closely"} name="Polio round 1" />);
    expect(container).toHaveTextContent("Follow Polio round 1 closely");
    expect(container.querySelector("strong")).toHaveTextContent("Polio round 1");
  });

  it("shows the text alone when it has no place for the name", () => {
    const { container } = render(<WithName text="Plain" name="x" />);
    expect(container.textContent).toBe("Plain");
  });
});
