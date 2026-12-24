// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider, useToast } from "../src/components/ui.jsx";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("the message shown after an action", () => {
  let host, root, toast;
  const Grab = () => ((toast = useToast()), null);
  const shown = () => [...host.querySelectorAll(".fw-toast")].map((t) => t.textContent);

  beforeEach(async () => {
    vi.useFakeTimers();
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
    await act(async () => root.render(<ToastProvider><Grab /></ToastProvider>));
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.useRealTimers();
  });

  it("closes only the message whose close button is pressed", async () => {
    await act(async () => { toast("Saved.", "success"); toast("Not saved.", "error"); });
    expect(shown()).toEqual(["Saved.", "Not saved."]);
    await act(async () => host.querySelector(".fw-toast.success button").click());
    expect(shown()).toEqual(["Not saved."]);
  });

  it("goes away by itself, an error later than a success", async () => {
    await act(async () => { toast("Saved.", "success"); toast("Not saved.", "error"); });
    await act(async () => vi.advanceTimersByTime(4000));
    expect(shown()).toEqual(["Not saved."]);
    await act(async () => vi.advanceTimersByTime(3000));
    expect(shown()).toEqual([]);
  });
});
