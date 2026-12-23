import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import Assistant, { AssistantPlace } from "./Assistant";

const ADDRESS = "https://assistant.example.org/assistant";
const setAddress = (value) => {
  window.globalConfigs = { getConfig: (key) => (key === "ASSISTANT_URL" ? value : undefined) };
};
const Where = () => <output>{useLocation().pathname}</output>;

const show = (props) => (
  <MemoryRouter>
    <AssistantPlace {...props} />
    <Assistant />
    <Where />
  </MemoryRouter>
);
const chat = () => document.querySelector("campaign-assistant");

beforeEach(() => setAddress(`${ADDRESS}/`));
afterEach(() => {
  delete window.globalConfigs;
});

describe("Assistant", () => {
  // First, because the chat is loaded once and then kept.
  it("shows nothing and loads nothing without an address", () => {
    setAddress("");
    render(show({ place: "Nigeria" }));
    expect(chat()).toBeNull();
    expect(document.head.querySelector("script")).toBeNull();
  });

  it("shows the chat of the assistant service, by its name", () => {
    render(show());
    expect(chat()).toHaveAttribute("name", "Kalenda");
    expect(document.head.querySelector("script").src).toBe(`${ADDRESS}/campaign-assistant.js`);
    expect(document.head.querySelector("script").type).toBe("module");
  });

  it("tells the chat which country is on screen", () => {
    const { rerender } = render(show({ place: "Nigeria" }));
    expect(chat().context).toEqual({ place: "Nigeria" });
    rerender(show({ place: null }));
    expect(chat().context).toBeNull();
  });

  it("keeps the same chat when another page is opened, and loads it once", () => {
    const first = render(show({ place: "Nigeria" }));
    const before = chat();
    first.unmount();
    expect(chat()).toBeNull();
    render(show());
    expect(chat()).toBe(before);
    expect(document.head.querySelectorAll("script")).toHaveLength(1);
  });

  it("opens a campaign that is clicked in the chat", () => {
    render(show());
    fireEvent(chat(), new CustomEvent("campaign-assistant:open", { detail: { id: "a b" } }));
    expect(screen.getByRole("status")).toHaveTextContent("/campaigns/a%20b");
  });

  it("opens this site's own pages in the same tab, and leaves other addresses alone", () => {
    render(show());
    const go = (url) => {
      const e = new CustomEvent("campaign-assistant:go", { detail: { url }, cancelable: true });
      fireEvent(chat(), e);
      return e.defaultPrevented;
    };
    expect(go(`${window.location.origin}/my/add`)).toBe(true);
    expect(screen.getByRole("status")).toHaveTextContent("/my/add");
    expect(go("https://elsewhere.example.org/my/add")).toBe(false);
    expect(screen.getByRole("status")).toHaveTextContent("/my/add");
  });
});
