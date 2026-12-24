import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

/** The footer as built with these settings: the config is read once, when the module loads. */
async function footer(env: Record<string, string> = {}) {
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  const { PoweredByDigit } = await import("./PoweredByDigit");
  render(<PoweredByDigit />);
}

it("shows DIGIT's footer image kept in this app, and links nowhere unless a page is set", async () => {
  await footer();
  expect(screen.getByAltText("Powered by DIGIT")).toHaveAttribute("src", "/digit-footer.png");
  expect(screen.queryByRole("link")).not.toBeInTheDocument();
});

it("links to the page that is set", async () => {
  await footer({ VITE_DIGIT_HOME_URL: "https://www.example.org/" });
  const link = screen.getByRole("link", { name: "Powered by DIGIT" });
  expect(link).toHaveAttribute("href", "https://www.example.org/");
  expect(link).toHaveAttribute("rel", "noopener noreferrer");
});

it("says it in words if the image can't load", async () => {
  await footer();
  fireEvent.error(screen.getByAltText("Powered by DIGIT"));
  expect(screen.queryByAltText("Powered by DIGIT")).not.toBeInTheDocument();
  expect(screen.getByText("DIGIT")).toBeInTheDocument();
});
