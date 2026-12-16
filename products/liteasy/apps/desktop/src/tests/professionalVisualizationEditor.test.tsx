import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { ProfessionalVisualizationEditor } from "../app/features/visualization/ProfessionalVisualizationEditor";
import type { VisualizationArtifactV1 } from "../app/features/visualization/visualizationArtifact.types";
import { makeVisualizationArtifactFixture } from "./fixtures/visualizationArtifactFixtures";

const artifact = makeVisualizationArtifactFixture({ modality: "function_plot" }) as VisualizationArtifactV1;
const renderer = {
  id: "fixture",
  modality: "function_plot" as const,
  version: "1",
  render(value: VisualizationArtifactV1) {
    return <output>{value.spec.modality === "function_plot" ? value.spec.payload.expression : ""}</output>;
  }
};

afterEach(() => { cleanup(); localStorage.clear(); });

test("validates edited scientific parameters and restores the saved overlay", () => {
  const view = render(<ProfessionalVisualizationEditor artifact={artifact} renderer={renderer} />);
  const expression = screen.getByLabelText("表达式");
  fireEvent.change(expression, { target: { value: "unknown(x)" } });
  fireEvent.click(screen.getByRole("button", { name: "校验并应用" }));
  expect(screen.getByRole("alert")).toHaveTextContent("function_plot_expression_forbidden");
  expect(screen.getByText("x", { selector: "output" })).toBeInTheDocument();
  fireEvent.change(expression, { target: { value: "x*x" } });
  fireEvent.click(screen.getByRole("button", { name: "校验并应用" }));
  expect(screen.getByText("x*x", { selector: "output" })).toBeInTheDocument();
  expect(artifact.spec.modality === "function_plot" && artifact.spec.payload.expression).toBe("x");
  fireEvent.click(screen.getByRole("button", { name: "撤销" }));
  expect(screen.getByText("x", { selector: "output" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "重做" }));
  view.unmount();
  render(<ProfessionalVisualizationEditor artifact={artifact} renderer={renderer} />);
  expect(screen.getByText("x*x", { selector: "output" })).toBeInTheDocument();
});
