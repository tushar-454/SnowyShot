import { resolve } from "node:path";

// Bundles the real engine for the fidelity tests. Not shipped.
export default {
  root: import.meta.dirname,
  resolve: {
    alias: [
      {
        find: /^@snowyshot\/engine$/,
        replacement: resolve(
          import.meta.dirname,
          "../../../packages/snowy-engine/src/index.ts",
        ),
      },
      {
        find: /^@snowyshot\/engine\/(.*)$/,
        replacement: resolve(
          import.meta.dirname,
          "../../../packages/snowy-engine/src/$1.ts",
        ),
      },
    ],
  },
  logLevel: "warn",
  build: {
    outDir: resolve(
      import.meta.dirname,
      "../../../test-results/engine-harness",
    ),
    emptyOutDir: true,
    target: "es2022",
    minify: false,
    lib: {
      entry: resolve(import.meta.dirname, "entry.ts"),
      formats: ["iife"],
      name: "SnowyHarness",
      fileName: () => "harness.js",
    },
  },
};
