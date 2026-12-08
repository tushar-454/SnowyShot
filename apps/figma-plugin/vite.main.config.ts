import { defineConfig } from "vite";
import { resolve } from "node:path";

// The plugin main thread runs in Figma's sandbox: no DOM, no Node. One IIFE file.
export default defineConfig({
  define: {
    __SNOWYSHOT_BUILD__: JSON.stringify(
      process.env.SNOWYSHOT_BUILD_ID ?? "dev",
    ),
  },
  logLevel: "warn",
  build: {
    outDir: "dist-main",
    emptyOutDir: true,
    target: "es2019",
    minify: true,
    lib: {
      entry: resolve(import.meta.dirname, "src/main/index.ts"),
      formats: ["iife"],
      name: "SnowyShotMain",
      fileName: () => "code.js",
    },
  },
});
