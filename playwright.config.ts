import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./tests/browser", timeout: 45000, expect: { timeout: 10000 },
  fullyParallel: false, workers: 1, retries: 0,
  reporter: [["list"], ["json", { outputFile: "artifacts/audit/browser-results.json" }]],
  use: {
    baseURL: process.env.BASE_URL || "http://localhost:3000",
    viewport: { width: 1440, height: 960 }, reducedMotion: "reduce",
    headless: true, launchOptions: { args: ["--enable-unsafe-swiftshader"] },
    screenshot: "only-on-failure", trace: "retain-on-failure",
  },
  outputDir: "artifacts/audit/browser-traces",
});
