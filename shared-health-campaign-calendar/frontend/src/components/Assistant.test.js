import { act, fireEvent, render, screen } from "@testing-library/react";
import Assistant, { Buddy } from "./Assistant";

const openChat = () => fireEvent.click(screen.getByRole("button", { name: "SHCC_KALENDA_OPEN" }));

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe("Assistant", () => {
  it("opens with a greeting and suggestions for every country, ready to type", () => {
    render(<Assistant />);
    openChat();
    expect(screen.getByRole("dialog", { name: "SHCC_KALENDA" })).toBeInTheDocument();
    expect(screen.getByText(/SHCC_KALENDA_HELLO$/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "SHCC_KALENDA_ASK_POLIO" })).toBeInTheDocument();
    expect(screen.getByLabelText("SHCC_KALENDA_QUESTION")).toHaveFocus();
  });

  it("answers honestly that it is not connected yet, after a short pause", () => {
    render(<Assistant />);
    openChat();
    fireEvent.change(screen.getByLabelText("SHCC_KALENDA_QUESTION"), { target: { value: "  What runs today? " } });
    fireEvent.click(screen.getByRole("button", { name: "SHCC_KALENDA_SEND" }));
    expect(screen.getByText("What runs today?")).toBeInTheDocument();
    expect(screen.getByText("SHCC_KALENDA_TYPING")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "SHCC_KALENDA_ASK_TODAY" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "SHCC_KALENDA_SEND" }));
    act(() => jest.advanceTimersByTime(900));
    expect(screen.getByText("SHCC_KALENDA_NOT_YET")).toBeInTheDocument();
    expect(screen.getByLabelText("SHCC_KALENDA_QUESTION")).toHaveValue("");
  });

  it("asks a suggestion, ignores an empty question, and uses the page's own reply", () => {
    render(<Assistant notYetKey="SHCC_OTHER_REPLY" />);
    openChat();
    fireEvent.click(screen.getByRole("button", { name: "SHCC_KALENDA_SEND" }));
    expect(screen.queryByText("SHCC_KALENDA_TYPING")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "SHCC_KALENDA_ASK_WHO" }));
    act(() => jest.advanceTimersByTime(900));
    expect(screen.getByText("SHCC_OTHER_REPLY")).toBeInTheDocument();
  });

  it("speaks about the country on screen, and says when the page changes", () => {
    const { rerender } = render(<Assistant place="Nigeria" />);
    openChat();
    expect(screen.getByRole("button", { name: "SHCC_KALENDA_ASK_TODAY_IN" })).toBeInTheDocument();
    expect(screen.getByPlaceholderText("SHCC_KALENDA_PLACEHOLDER_PLACE")).toBeInTheDocument();
    rerender(<Assistant place="Chad" />);
    expect(screen.queryByText("SHCC_KALENDA_NOW_PLACE")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "SHCC_KALENDA_ASK_NEXT_IN" }));
    act(() => jest.advanceTimersByTime(900));
    rerender(<Assistant place={null} />);
    expect(screen.getByText("SHCC_KALENDA_NOW_ALL")).toBeInTheDocument();
    rerender(<Assistant place="Chad" />);
    expect(screen.getByText("SHCC_KALENDA_NOW_PLACE")).toBeInTheDocument();
  });

  it("closes with Escape, the close button or the opener, giving focus back", () => {
    render(<Assistant />);
    const opener = screen.getByRole("button", { name: "SHCC_KALENDA_OPEN" });
    openChat();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
    openChat();
    fireEvent.keyDown(window, { key: "a" });
    fireEvent.click(screen.getByRole("button", { name: "SHCC_CLOSE" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    openChat();
    openChat();
    expect(opener).toHaveAttribute("aria-expanded", "false");
  });

  it("waves while the opener is hovered or focused", () => {
    const { container } = render(<Assistant />);
    const opener = screen.getByRole("button", { name: "SHCC_KALENDA_OPEN" });
    fireEvent.mouseEnter(opener);
    expect(container.querySelector(".kal-bud.is-waving")).not.toBeNull();
    fireEvent.mouseLeave(opener);
    expect(container.querySelector(".kal-bud.is-waving")).toBeNull();
    fireEvent.focus(opener);
    expect(container.querySelector(".kal-bud.is-waving")).not.toBeNull();
    fireEvent.blur(opener);
    expect(container.querySelector(".kal-bud.is-waving")).toBeNull();
  });
});

describe("Buddy", () => {
  it("looks towards the pointer", () => {
    const raf = jest.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      cb();
      return 1;
    });
    const { container } = render(<Buddy />);
    container.querySelector("svg").getBoundingClientRect = () => ({ left: 0, top: 0, width: 56, height: 56 });
    // jsdom's pointer events carry no coordinates, so a mouse event stands in.
    act(() => {
      window.dispatchEvent(new MouseEvent("pointermove", { clientX: 500, clientY: 25 }));
    });
    expect(container.querySelector("g g").getAttribute("transform")).toMatch(/^translate\(1\.80 /);
    raf.mockRestore();
  });
});
