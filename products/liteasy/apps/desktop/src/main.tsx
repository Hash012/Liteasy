import { SurfaceErrorBoundary } from "./app/shared/ui/SurfaceErrorBoundary";
import { installSurfaceErrorListeners } from "./app/shared/ui/surfaceDiagnostics";
import { initializeUiLanguage } from "./app/controllers/initializeUiLanguage";
import { message } from "./app/shared/i18n/i18n";
import "./app/shared/i18n/language.css";
import React from "react";
import ReactDOM from "react-dom/client";
import { restoreWebDavPreferences, reportWebDavRestoreError } from "./app/features/webdav/webdavPreferences";
import { ApplicationThemeProvider, initializeApplicationAppearance } from "./app/features/theme/ApplicationThemeProvider";
import "./app/styles/app.css";
import "./app/features/theme/appearance.css";

// WebView2 exposes precision touchpad pinch as Ctrl+wheel. Let document
// and canvas handlers consume it first, then suppress page-wide magnification.
if ("__TAURI_INTERNALS__" in window && navigator.userAgent.includes("Windows")) {
  const preventWindowZoom = (event: WheelEvent) => {
    if (event.ctrlKey && event.cancelable && !event.defaultPrevented) event.preventDefault();
  };
  window.addEventListener("wheel", preventWindowZoom, { passive: false });
  import.meta.hot?.dispose(() => window.removeEventListener("wheel", preventWindowZoom));
}

async function start() {
  const { initializeRuntimeProfile } = await import("./app/features/local-recovery/runtimeProfile");
  const recovery = await initializeRuntimeProfile();
  if (recovery || import.meta.env.DEV && import.meta.env.VITE_LITEASY_LOCAL_ONLY === "1") {
    const { initializeLocalDevelopment } = await import("./app/features/workbench/localDevelopment");
    initializeLocalDevelopment();
  }
  if (!recovery) { try { await restoreWebDavPreferences(); } catch (error) { reportWebDavRestoreError(error); } }
  await initializeUiLanguage();
  const { default: App } = await import("./App");
  initializeApplicationAppearance();
  installSurfaceErrorListeners();
  ReactDOM.createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
      <ApplicationThemeProvider>
        <SurfaceErrorBoundary surface="workspace"><App /></SurfaceErrorBoundary>
      </ApplicationThemeProvider>
    </React.StrictMode>
  );
}
void start().catch((error) => {
  const root = document.getElementById("root");
  if (root) { root.setAttribute("role", "alert"); root.textContent = message("app.startup.failed", { detail: error instanceof Error ? error.message : String(error) }); }
});
