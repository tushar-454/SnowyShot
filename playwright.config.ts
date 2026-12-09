import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/browser",
  workers: 1,
  timeout: 70_000,
  expect: { timeout: 12_000 },
  reporter: "list",
  projects: [
    {
      name: "chromium",
      testMatch: ["extension.spec.ts", "lifecycle.spec.ts"],
    },
    { name: "offline", testMatch: "offline.spec.ts" },
    { name: "visual", testMatch: "visual.spec.ts" },
    { name: "benchmark", testMatch: "benchmark.spec.ts" },
    { name: "fidelity", testMatch: "fidelity.spec.ts" },
  ],
});
