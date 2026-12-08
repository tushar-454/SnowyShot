import { defineConfig, type Plugin } from "vite";
import tailwindcss from "@tailwindcss/vite";
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { resolve } from "node:path";

const fontsDir = resolve(import.meta.dirname, "../extension/public/fonts");
const fontFiles = [
  "NotoSans-Regular.ttf",
  "NotoSans-Bold.ttf",
  "NotoSans-Italic.ttf",
  "NotoSans-BoldItalic.ttf",
  "NotoSansBengali-Regular.ttf",
  "NotoSansBengali-Bold.ttf",
];

/** Embeds the fallback metric fonts as gzip+base64 so ui.html is self-contained. */
function bundledFonts(): Plugin {
  const id = "virtual:bundled-fonts";
  return {
    name: "snowyshot-bundled-fonts",
    resolveId: (source) => (source === id ? `\0${id}` : undefined),
    load(source) {
      if (source !== `\0${id}`) return undefined;
      const entries = fontFiles.map(
        (file) =>
          `${JSON.stringify(file)}: ${JSON.stringify(gzipSync(readFileSync(resolve(fontsDir, file)), { level: 9 }).toString("base64"))}`,
      );
      return `export default {${entries.join(",")}};`;
    },
  };
}

/** The measurement bundle that runs inside the sandboxed render frame. */
function frameScript(): Plugin {
  const id = "virtual:frame-script";
  const file = resolve(import.meta.dirname, "dist-frame/frame.js");
  return {
    name: "snowyshot-frame-script",
    resolveId: (source) => (source === id ? `\0${id}` : undefined),
    load(source) {
      if (source !== `\0${id}`) return undefined;
      this.addWatchFile(file);
      return `export default ${JSON.stringify(readFileSync(file, "utf8"))};`;
    },
  };
}

/** Inlines the built JS and CSS into ui.html: Figma serves one HTML file. */
function inlineAssets(): Plugin {
  return {
    name: "snowyshot-inline",
    enforce: "post",
    generateBundle(_options, bundle) {
      const html = Object.values(bundle).find(
        (file) => file.type === "asset" && file.fileName.endsWith(".html"),
      );
      if (!html || html.type !== "asset") return;
      let source = String(html.source);
      for (const [name, file] of Object.entries(bundle)) {
        if (file.type === "chunk" && file.isEntry) {
          const code = file.code.replace(/<\/script/gi, "<\\/script");
          source = source.replace(
            new RegExp(
              `<script[^>]*src="[^"]*${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"[^>]*></script>`,
            ),
            () => `<script type="module">${code}</script>`,
          );
          delete bundle[name];
        } else if (file.type === "asset" && name.endsWith(".css")) {
          source = source.replace(
            new RegExp(
              `<link[^>]*href="[^"]*${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"[^>]*>`,
            ),
            () => `<style>${String(file.source)}</style>`,
          );
          delete bundle[name];
        }
      }
      html.source = source;
    },
  };
}

export default defineConfig({
  define: {
    __SNOWYSHOT_BUILD__: JSON.stringify(
      process.env.SNOWYSHOT_BUILD_ID ?? "dev",
    ),
  },
  root: import.meta.dirname,
  plugins: [tailwindcss(), bundledFonts(), frameScript(), inlineAssets()],
  logLevel: "warn",
  build: {
    outDir: "dist-ui",
    emptyOutDir: true,
    target: "es2022",
    cssCodeSplit: false,
    assetsInlineLimit: 100_000_000,
    modulePreload: false,
    rollupOptions: {
      input: resolve(import.meta.dirname, "ui.html"),
      onwarn(warning, warn) {
        if (warning.code === "MODULE_LEVEL_DIRECTIVE") return;
        warn(warning);
      },
    },
  },
});
