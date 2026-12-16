import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { configureVisualizationOverlayScope, useVisualizationOverlay } from "../app/features/visualization/visualizationOverlay";

function Fixture({ id }: { id: string }) {
  const overlay = useVisualizationOverlay(id, "original", (value): value is string => typeof value === "string");
  return <><output>{overlay.value}</output><button onClick={() => overlay.update("edited")}>edit</button></>;
}

afterEach(() => { cleanup(); configureVisualizationOverlayScope(undefined); localStorage.clear(); });

test("isolates accounts and loads the correct artifact on scope and identity changes", () => {
  configureVisualizationOverlayScope("account-a");
  const view = render(<Fixture id="one" />);
  fireEvent.click(screen.getByRole("button", { name: "edit" }));
  expect(screen.getByText("edited")).toBeInTheDocument();
  act(() => { configureVisualizationOverlayScope("account-b"); });
  expect(screen.getByText("original")).toBeInTheDocument();
  view.rerender(<Fixture id="two" />);
  expect(screen.getByText("original")).toBeInTheDocument();
  act(() => { configureVisualizationOverlayScope("account-a"); });
  expect(screen.getByText("original")).toBeInTheDocument();
  view.rerender(<Fixture id="one" />);
  expect(screen.getByText("edited")).toBeInTheDocument();
});
