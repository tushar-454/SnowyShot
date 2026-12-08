import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: [
      "tests/unit/**/*.test.ts",
      "tests/integration/**/*.test.ts",
      "tests/figma-plugin/unit/**/*.test.{ts,tsx}",
      "tests/figma-plugin/integration/**/*.test.{ts,tsx}",
    ],
  },
});
