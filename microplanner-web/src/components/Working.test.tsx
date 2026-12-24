import { act, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Working } from "./Working";

afterEach(() => vi.useRealTimers());

it("says what is happening and counts the seconds of a long wait", () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
  render(<Working title="Building the plan…" detail="That can take up to a minute." />);
  expect(screen.getByRole("status")).toHaveTextContent("Building the plan…");
  expect(screen.getByText("That can take up to a minute.")).toBeInTheDocument();
  expect(screen.queryByText(/\d+ s$/)).not.toBeInTheDocument(); // not for a short wait
  act(() => vi.advanceTimersByTime(12_000));
  expect(screen.getByText("12 s")).toBeInTheDocument();
});
