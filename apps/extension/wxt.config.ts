import { defineConfig } from "wxt";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  modules: ["@wxt-dev/module-react"],
  manifestVersion: 3,
  vite: () => ({ plugins: [tailwindcss()] }),
  manifest: {
    name: "SnowyShot",
    description: "The offline-first web toolkit for Figma.",
    permissions: [
      "activeTab",
      "scripting",
      "storage",
      "clipboardWrite",
      "debugger",
    ],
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
        description: "Open SnowyShot",
        suggested_key: { default: "Alt+Shift+S" },
      },
      "select-element": { description: "Select elements for Figma capture" },
    },
  },
  zip: { name: "snowyshot", excludeSources: ["**/test-results/**"] },
});
