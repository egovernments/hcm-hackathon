import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test } from "vitest";
import AssistantApp from "./AssistantApp";

const openCampaign = async (user) => {
  render(<AssistantApp />);
  await user.click(screen.getByRole("button", { name: "Continue" }));
  await user.click(await screen.findByRole("combobox", { name: "Tenant" }));
  await user.click(screen.getByRole("option", { name: "Demo North" }));
  await user.click(screen.getByRole("combobox", { name: "Campaign" }));
  await user.click(screen.getByRole("option", { name: /DEMO-001/ }));
};

test("asks for what it needs, previews, and schedules a report", async () => {
  const user = userEvent.setup();
  await openCampaign(user);
  await user.click(screen.getByRole("tab", { name: "Create a report" }));
  await user.click(screen.getByRole("button", { name: "Create Households" }));

  const dialog = within(screen.getByRole("dialog"));
  await user.click(await dialog.findByRole("button", { name: "Last 7 days" }));
  await user.click(await dialog.findByRole("button", { name: "Province A" }));
  await user.click(await dialog.findByRole("button", { name: /Schedule it/ }));
  await user.click(dialog.getByRole("button", { name: "Confirm schedule" }));

  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("status").textContent).toContain("Households is scheduled");
});

test("a template only asks for what it does not already know", async () => {
  const user = userEvent.setup();
  await openCampaign(user);
  await user.click(screen.getByRole("tab", { name: "Create a report" }));
  await user.click(screen.getByRole("button", { name: "Create Referred children" }));

  const dialog = within(screen.getByRole("dialog"));
  await user.click(await dialog.findByRole("button", { name: "Today" }));
  await user.click(await dialog.findByRole("button", { name: "Whole campaign" }));

  expect(await dialog.findByRole("button", { name: "Download now" })).toBeTruthy();
});

test("the floating chat greets the user and opens the chosen report", async () => {
  const user = userEvent.setup();
  await openCampaign(user);
  await user.click(screen.getByRole("button", { name: /Need a report/ }));

  const hello = within(screen.getByRole("dialog"));
  expect(hello.getByText(/Which report do you need/)).toBeTruthy();
  await user.click(hello.getByRole("button", { name: "Households" }));

  expect(screen.getByRole("dialog", { name: "Households assistant" })).toBeTruthy();
});
