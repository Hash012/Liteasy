import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";

const root = createRoot(document.getElementById("root")!);

if (import.meta.env.DEV && import.meta.env.MODE === "layout-preview") {
  void import("./preview/LayoutPreview").then(({ LayoutPreview }) => {
    root.render(<StrictMode><LayoutPreview /></StrictMode>);
  });
} else {
  root.render(<StrictMode><App /></StrictMode>);
}
