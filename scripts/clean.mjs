import { rm } from "node:fs/promises";
await Promise.all(
  [
    "apps/extension/.output",
    "apps/extension/.wxt",
    "test-results",
    "playwright-report",
    "coverage",
  ].map((path) => rm(path, { force: true, recursive: true })),
);
