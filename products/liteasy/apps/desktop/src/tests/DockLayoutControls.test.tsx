import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { expect, test } from "vitest";
import { DockLayoutControls } from "../app/layout/DockLayoutControls";

test("highlights the right panel only while it is expanded", async () => {
  function Fixture() {
    const [bottom, setBottom] = useState(true);
    return <DockLayoutControls collapsed={{ bottom: true, left: false, right: bottom }} onToggleRight={() => setBottom((value) => !value)} />;
  }
  render(<Fixture />);
  expect(screen.queryByRole("button", { name: /下栏/ })).toBeNull();
  const button = screen.getByRole("button", { name: "展开右侧栏" });
  expect(button).not.toHaveClass("active");
  expect(button).toHaveAttribute("aria-pressed", "false");
  await userEvent.click(button);
  expect(screen.getByRole("button", { name: "折叠右侧栏" })).toHaveClass("active");
  expect(button).toHaveAttribute("aria-expanded", "true");
  await userEvent.click(button);
  expect(button).not.toHaveClass("active");
});
