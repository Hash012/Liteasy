import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    fs: {
      allow: [
        ".",
        "../desktop/src/app/features/visualization",
        "../../packages/shared"
      ]
    }
  },
  test: {
    environment: "jsdom",
    setupFiles: "./src/tests/setup.ts"
  }
});
