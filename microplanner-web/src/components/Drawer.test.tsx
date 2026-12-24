import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { expect, it } from "vitest";
import { Drawer } from "./Drawer";

function Page() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>Open</button>
      {open && (
        <Drawer label="Panel" heading="Panel" onClose={() => setOpen(false)}>
          <button>Last</button>
        </Drawer>
      )}
    </>
  );
}

it("keeps the keyboard and the scrolling inside, and gives both back when it closes", async () => {
  const user = userEvent.setup();
  render(<Page />);
  await user.click(screen.getByRole("button", { name: "Open" }));
  expect(screen.getByRole("dialog")).toHaveFocus();
  expect(document.body.style.overflow).toBe("hidden");

  const [close, last] = [screen.getByRole("button", { name: "Close" }), screen.getByRole("button", { name: "Last" })];
  await user.tab();
  expect(close).toHaveFocus();
  await user.tab({ shift: true });
  expect(last).toHaveFocus();
  await user.tab();
  expect(close).toHaveFocus();

  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(document.body.style.overflow).toBe("");
  expect(screen.getByRole("button", { name: "Open" })).toHaveFocus();
});
