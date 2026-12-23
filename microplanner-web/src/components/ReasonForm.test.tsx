import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ReasonForm } from "./ReasonForm";

describe("ReasonForm", () => {
  it("needs a reason before it can be sent, and sends it trimmed", async () => {
    const onSubmit = vi.fn();
    render(<ReasonForm submitLabel="Remove" onSubmit={onSubmit} />);
    const send = screen.getByRole("button", { name: "Remove" });
    expect(send).toBeDisabled();

    await userEvent.type(screen.getByRole("textbox", { name: "Why?" }), "  Counted twice  ");
    expect(send).toBeEnabled();
    await userEvent.click(send);
    expect(onSubmit).toHaveBeenCalledWith("Counted twice");
  });

  it("can be sent without a reason when the reason is optional", async () => {
    const onSubmit = vi.fn();
    render(<ReasonForm optional submitLabel="Reject" onSubmit={onSubmit} />);
    await userEvent.click(screen.getByRole("button", { name: "Reject" }));
    expect(onSubmit).toHaveBeenCalledWith("");
  });

  it("stays closed while the fields above are not complete, or while busy", () => {
    const { rerender } = render(<ReasonForm optional disabled submitLabel="Save" onSubmit={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    rerender(<ReasonForm optional busy submitLabel="Save" onSubmit={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("offers Cancel only when there is something to cancel", async () => {
    const onCancel = vi.fn();
    const { rerender } = render(<ReasonForm submitLabel="Save" onSubmit={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    rerender(<ReasonForm submitLabel="Save" onSubmit={vi.fn()} onCancel={onCancel} />);
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalled();
  });

  it("shows the error of the last try", () => {
    render(<ReasonForm submitLabel="Save" onSubmit={vi.fn()} error={new Error("the site serves villages")} />);
    expect(screen.getByRole("alert")).toHaveTextContent("the site serves villages");
  });
});
