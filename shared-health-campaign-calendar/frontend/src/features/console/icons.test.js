import { render } from "@testing-library/react";
import { Icon, ICON_NAMES } from "./icons";

describe("console icons", () => {
  it("draws every icon, hidden from screen readers", () => {
    ICON_NAMES.forEach((name) => {
      const { container, unmount } = render(<Icon name={name} />);
      const svg = container.querySelector("svg");
      expect(svg).toHaveAttribute("aria-hidden", "true");
      expect(svg).toHaveAttribute("width", "20");
      expect(container.querySelector("path").getAttribute("d")).not.toBe("");
      unmount();
    });
  });

  it("takes a size and a class, and draws nothing for an unknown name", () => {
    const { container } = render(<Icon name="nope" size={16} className="x" />);
    expect(container.querySelector("svg")).toHaveClass("x");
    expect(container.querySelector("svg")).toHaveAttribute("height", "16");
    expect(container.querySelector("path").getAttribute("d")).toBe("");
  });
});
