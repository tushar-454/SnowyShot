import { defineConfig } from "@playwright/test";

// Browser tests for the Figma plugin. The plugin UI and renderer run in real
// Chromium; the Figma Plugin API is a mock (see docs/FIGMA_PLUGIN_TESTING.md).
export default defineConfig({
  testDir: "./tests/figma-plugin/browser",
  globalSetup: "./tests/figma-plugin/browser/global-setup.ts",
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: "list",
  outputDir: "test-results/figma-plugin",
  projects: [
    {
      name: "e2e",
      testMatch: [
        "import.spec.ts",
        "security.spec.ts",
        "inputs.spec.ts",
        "reliability.spec.ts",
      ],
    },
    { name: "offline", testMatch: "offline.spec.ts" },
    { name: "visual", testMatch: ["fidelity.spec.ts", "ui.spec.ts"] },
    { name: "benchmark", testMatch: "benchmark.spec.ts" },
  ],
});
