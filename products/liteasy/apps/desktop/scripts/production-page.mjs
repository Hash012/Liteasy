import { existsSync, statSync } from "node:fs";
import { resolve, sep } from "node:path";

// Use a clean context with the WebView origin and no fallback to localhost,
// browser caches, service workers, or the real account endpoints.
export async function withProductionPage(directory, action, observe = () => {}) {
  const { chromium } = await import("playwright");
  const channel = process.platform === "win32" ? "msedge" :
    process.env.GITHUB_ACTIONS === "true" && existsSync("/usr/bin/google-chrome") ? "chrome" : undefined;
  const browser = await chromium.launch({ channel });
  try {
    const origin = "https://tauri.localhost";
    const context = await browser.newContext({ locale:"zh-CN", serviceWorkers:"block", offline:true, viewport:{ width:1600, height:1000 } });
    await context.routeWebSocket(/.*/, socket => socket.close());
    await context.route("**/*", route => {
      const url = new URL(route.request().url());
      const file = resolve(directory, "." + (url.pathname === "/" ? "/index.html" : url.pathname));
      const local = url.origin === origin && file.startsWith(directory + sep);
      if (local && statSync(file, { throwIfNoEntry:false })?.isFile()) {
        observe(url.pathname, 200);
        return route.fulfill({ path:file });
      }
      observe(local ? url.pathname : null, 404);
      return route.fulfill({ status:404, headers:{ "Access-Control-Allow-Origin":"*" }, json:{} });
    });
    const page = await context.newPage();
    await page.addInitScript(() => localStorage.setItem("liteasy.account.suppress-login-reminder.v1", "true"));
    await page.goto(origin);
    await page.getByTestId("workbench-layout").waitFor();
    await action(page, browser.version());
  } finally {
    await browser.close();
  }
}
