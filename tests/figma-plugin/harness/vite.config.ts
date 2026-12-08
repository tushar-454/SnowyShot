import { resolve } from "node:path";

// Builds the real renderer + engine for browser tests. Not shipped.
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
    outDir: resolve(import.meta.dirname, "../../../test-results/figma-harness"),
    emptyOutDir: true,
    target: "es2022",
    minify: false,
    rollupOptions: {
      input: { host: resolve(import.meta.dirname, "host.html") },
    },
  },
};
