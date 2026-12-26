import { defineConfig } from "@playwright/test";

const externalBaseUrl = process.env.PLAYWRIGHT_BASE_URL;

export default defineConfig({
  testDir: "./src/tests/browser",
  use: {
    // Existing UI assertions run in Chinese; language-switch tests opt into other locales.
    locale: "zh-CN",
    baseURL: externalBaseUrl ?? "http://127.0.0.1:1425",
    ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH
      ? { launchOptions: { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } }
      : {}),
    screenshot: "only-on-failure"
  },
  webServer: externalBaseUrl
    ? undefined
    : {
        command: "npx vite --host 127.0.0.1 --port 1425 --strictPort",
        // Wait for this Vite process to bind. Probing an unused loopback port
        // before launch can stall on WSL. --strictPort rejects other checkouts.
        wait: { stdout: /Local:.*127\.0\.0\.1.*1425/ },
        reuseExistingServer: false
      }
});
