import { defineConfig } from "vite";
import { resolve } from "node:path";

// The measurement bundle runs inside the opaque-origin render frame. One IIFE,
// no external requests, injected into the sanitized document with a CSP nonce.
export default defineConfig({
  define: {
    __SNOWYSHOT_BUILD__: JSON.stringify(
      process.env.SNOWYSHOT_BUILD_ID ?? "dev",
    ),
  },
  logLevel: "warn",
  build: {
    outDir: "dist-frame",
    emptyOutDir: true,
    target: "es2022",
    minify: true,
    lib: {
      entry: resolve(import.meta.dirname, "src/frame/entry.ts"),
      formats: ["iife"],
      name: "SnowyShotFrame",
      fileName: () => "frame.js",
    },
  },
});
