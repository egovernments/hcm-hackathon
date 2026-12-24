import { expect, test } from "vitest";
import { focusTarget } from "./focus";

const page = { body: { isConnected: true }, querySelector: () => "chat" };

test("focus goes back to what opened the window", () => {
  const opener = { isConnected: true };
  expect(focusTarget(opener, page)).toBe(opener);
});

test("focus goes to the chat when the opener is gone or was never known", () => {
  expect(focusTarget({ isConnected: false }, page)).toBe("chat");
  expect(focusTarget(page.body, page)).toBe("chat");
  expect(focusTarget(null, page)).toBe("chat");
});
