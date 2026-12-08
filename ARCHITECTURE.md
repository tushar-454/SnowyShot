# Architecture

**apps/extension** owns WXT entrypoints, tool UI, typed IPC, local storage and Chromium services. **packages/snowy-engine** owns conversion, local resource policy, scene metadata, clipboard generation and validation, and portable archives.

An isolated content script mounts the React toolbar in a Shadow DOM and measures the live page. SnowyEngine analyzes the selected DOM in chunks. One invocation of Figit converts computed styles and geometry to nodes. SnowyEngine enriches image fills, attaches accessible nested content, validates and orders layers, and encodes the design with Fig Kiwi.

SnowyEngine passes custom image and font loaders. Figit uses bundled fontkit for font metadata and glyph metrics. Local files, accessible browser cache entries, origin-clean canvas pixels and bundled font faces get precedence. The runtime does not fetch a remote font catalog.

The toolbar writes an HTML clipboard item containing the Kiwi payload. Archive import validates scene metadata and the native bytes. It does not reconvert content. Optional history lives in extension-owned IndexedDB through Dexie. Transactions keep capture entries and shared payload references consistent.

A Manifest V3 service worker brokers authorized injection, local file reads, device emulation, screenshots and browser media downloads. IPC is validated with Zod. Responsive state is scoped by tab and browser session. Screenshot capture hides SnowyShot overlays and accessible form fields, then restores the page styles in a cleanup path.

**apps/figma-plugin** is a second front end for the same engine. A sandboxed render frame runs SnowyEngine on sanitized HTML, the plugin UI validates the resulting normalized scene, and a Plugin API importer builds native layers. It has no conversion code of its own. See [Figma plugin architecture](docs/FIGMA_PLUGIN_ARCHITECTURE.md).
