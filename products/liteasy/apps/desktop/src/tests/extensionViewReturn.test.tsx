import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { ExtensionViewHost } from "../app/features/extensions/ExtensionViews";

test("an unavailable extension keeps a named host and an explicit return to extension management", () => {
  const manage = vi.fn();
  render(<ExtensionViewHost dockId="removed" onManage={manage} />);
  expect(screen.getByRole("region", { name: "扩展页面" })).toHaveTextContent("原记录仍保留");
  fireEvent.click(screen.getByRole("button", { name: "管理扩展" }));
  expect(manage).toHaveBeenCalledOnce();
  expect(screen.queryByRole("button", { name: "扩展命令" })).toBeNull();
});
