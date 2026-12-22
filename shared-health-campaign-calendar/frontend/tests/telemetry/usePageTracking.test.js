import { act, render } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";

jest.mock("../../src/telemetry/index", () => ({ trackPageView: jest.fn() }));

const { trackPageView } = require("../../src/telemetry/index");
const { usePageTracking } = require("../../src/telemetry/usePageTracking");

let go;
const Page = () => {
  usePageTracking();
  go = useNavigate();
  return null;
};

const renderAt = (path) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="*" element={<Page />} />
      </Routes>
    </MemoryRouter>
  );

describe("usePageTracking", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    trackPageView.mockClear();
  });
  afterEach(() => jest.useRealTimers());

  it("sends one page view after the page has set its title", () => {
    renderAt("/");
    expect(trackPageView).not.toHaveBeenCalled();
    act(() => jest.runAllTimers());
    expect(trackPageView).toHaveBeenCalledTimes(1);
    expect(trackPageView).toHaveBeenCalledWith(window.location.pathname);
  });

  it("sends another page view when the route changes, but not for a query change", () => {
    renderAt("/");
    act(() => jest.runAllTimers());
    act(() => go("/privacy"));
    act(() => jest.runAllTimers());
    expect(trackPageView).toHaveBeenCalledTimes(2);
    act(() => go("/privacy?x=1"));
    act(() => jest.runAllTimers());
    expect(trackPageView).toHaveBeenCalledTimes(2);
  });

  it("sends nothing when the page is left before the title is set", () => {
    const { unmount } = renderAt("/");
    unmount();
    act(() => jest.runAllTimers());
    expect(trackPageView).not.toHaveBeenCalled();
  });
});
