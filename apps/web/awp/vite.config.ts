import { awpStoragePlugin } from "./server/storagePlugin";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";
import { playwright } from "vite-plus/test/browser-playwright";
import "vite-plus/test/config";
import { tailwindPlugins } from "../vite/tailwind";

export default defineConfig({
  root: import.meta.dirname,
  plugins: [awpStoragePlugin(), react({ compiler: true }), tailwindPlugins(false)],
  resolve: { alias: { "~": `${import.meta.dirname}/../src` }, dedupe: ["react", "react-dom"] },
  server: {
    host: "127.0.0.1",
    port: 4310,
    strictPort: true,
    fs: { allow: [`${import.meta.dirname}/../../..`] },
  },
  preview: { host: "127.0.0.1", port: 4311, strictPort: true },
  build: { outDir: "../dist/awp", emptyOutDir: true },
  optimizeDeps: { include: ["@base-ui/react/alert-dialog"] },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: "awp-unit",
          include: ["../src/features/awp/**/*.test.ts", "server/**/*.test.ts"],
        },
      },
      {
        extends: true,
        test: {
          name: "awp-browser",
          include: ["../src/features/awp/**/*.browser.test.tsx"],
          api: { port: 24311, strictPort: false },
          browser: {
            enabled: true,
            headless: true,
            provider: playwright(),
            instances: [{ browser: "chromium" }],
            screenshotFailures: false,
          },
        },
      },
    ],
  },
});
