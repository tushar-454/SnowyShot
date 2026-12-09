import { defineConfig } from "wxt";
import tailwindcss from "@tailwindcss/vite";
import { version } from "../../package.json";

export default defineConfig({
  modules: ["@wxt-dev/module-react"],
  manifestVersion: 3,
  vite: () => ({ plugins: [tailwindcss()] }),
  manifest: {
    name: "SnowyShot",
    version_name: version,
    description: "The offline-first web toolkit for Figma.",
    permissions: [
      "activeTab",
      "scripting",
      "storage",
      "clipboardWrite",
      "debugger",
    ],
    // No popup: a click on the toolbar icon starts the floating toolbar.
    action: { default_title: "Open SnowyShot" },
    optional_permissions: ["downloads"],
    host_permissions: ["file:///*"],
    icons: {
      16: "icons/16.png",
      32: "icons/32.png",
      48: "icons/48.png",
      128: "icons/128.png",
    },
    commands: {
      "open-toolbar": {
        description: "Toggle SnowyShot toolbar",
        suggested_key: { default: "Alt+Shift+S" },
      },
      "select-element": { description: "Capture an element to Figma" },
      "capture-page": { description: "Capture full page to Figma" },
      "capture-viewport": { description: "Screenshot viewport" },
      inspect: { description: "Inspect element" },
      measure: { description: "Measure spacing" },
      color: { description: "Sample element color" },
    },
  },
  zip: {
    name: "snowyshot",
    artifactTemplate: "{{name}}-{{versionName}}-{{browser}}{{modeSuffix}}.zip",
    sourcesTemplate: "{{name}}-{{versionName}}-sources{{modeSuffix}}.zip",
    excludeSources: ["**/test-results/**"],
  },
});
