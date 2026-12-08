# SnowyShot for Figma: architecture

SnowyShot for Figma (`apps/figma-plugin`) turns a local `index.html`, a website ZIP, pasted HTML or a `.snowyshot` archive into native Figma layers. It runs entirely inside Figma Desktop, offline, and shares one conversion pipeline with the Chromium extension.

## One engine

`packages/snowy-engine` is the only converter. The plugin calls `SnowyEngine.convert({ includeFields: true })`, which runs Figit's DOM converter and the Kiwi encoder, then `toNativeScene` (`@snowyshot/engine/native`) to get a validated, normalized scene: typed nodes, paints, effects, text runs, vector networks and an asset table. The Figma importer is an adapter over that scene. There is no second HTML or CSS converter.

## Three isolated contexts

| Context                  | Runs                                                                       | Can touch                                         |
| ------------------------ | -------------------------------------------------------------------------- | ------------------------------------------------- |
| Main thread (`code.js`)  | `src/main`, `src/importer`: the Plugin API                                 | `figma`; no DOM, no `eval`, no network            |
| Plugin UI (`ui.html`)    | React UI, input readers, sanitizer, render orchestration                   | DOM; no `figma` global                            |
| Render frame (sandboxed) | `src/frame/entry.ts`: settles the page, runs SnowyEngine, builds the scene | Only its own document and a private `MessagePort` |

`manifest.json` sets `networkAccess.allowedDomains: ["none"]`, `documentAccess: "dynamic-page"` and `editorType: ["figma"]`. It requests no permissions and no proposed API. It carries a development `id` only (see Release).

## Data flow

1. **Input** (`src/inputs`): HTML file, pasted code, ZIP (fflate, bounded) or `.snowyshot`. File type is decided by content, not extension. ZIP paths are normalized and may not escape the project root; backslashes, NUL and drive letters are rejected; entry count, entry size, total size and expansion ratio are capped; a missing end-of-central-directory record is rejected.
2. **Sanitize** (`renderer/sanitizer.ts`, `renderer/css.ts`): DOMParser, css-tree stylesheet processing, DOMPurify. Scripts, inline handlers, forms' actions, iframes, objects and external URLs are removed. Every resource must resolve to a project file or a `data:` URL (`renderer/policy.ts`); bytes are sniffed, so HTML renamed `.png` is refused.
3. **Render** (`renderer/frame-host.ts`): the sanitized document is loaded into an offscreen `<iframe sandbox="allow-scripts">`, an opaque origin, with CSP `default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; connect-src 'none'; frame-src 'none'; script-src 'nonce-<random>'`. The only script is SnowyShot's own frame bundle (nonce-matched, built by `vite.frame.config.ts`); the page's scripts are already stripped. The frame cannot reach the UI document; it posts the result through a `MessageChannel` port handed over after a handshake, and the host ignores any message whose `event.source` is not the frame.
4. **Validate** (UI side): the frame result is parsed with strict zod schemas, the node tree is checked (depth, count, ranges), and every asset's size and MIME type is matched against the scene before it is trusted.
5. **Transfer**: typed `import.*` messages, chunked (`src/shared/messages.ts`), each carrying a job id. Stale or unknown job ids are dropped; asset messages are capped at 8 MB.
6. **Import** (`src/main/import-job.ts`, `src/importer`): `ImportSession` builds the nodes, tracks every created node for rollback, runs as a state machine with one terminal message per job, an inactivity watchdog and a synchronous, authoritative cancel, and inserts into the page that was current when the import started. Pre-existing content is never modified. On cancel or failure everything created is removed.

## Importer details

- Fonts (`font-manager.ts`): requested families are matched against `figma.listAvailableFontsAsync()`; a user font map is applied first, then style-aware fallback, then Inter; Bangla text falls back to Noto Sans Bengali metrics when the page font lacks the script. Font list and loads are time-bounded (a timeout stops our wait, not Figma's call), retried once on timeout only, and the fallback is limited to installed families that actually load. Replacements are reported; text is never dropped. See [FIGMA_PLUGIN_RELIABILITY.md](FIGMA_PLUGIN_RELIABILITY.md).
- Paints (`paint-writer.ts`): solid, linear/radial/angular gradients, image fills (bytes from the asset table via `figma.createImage`), strokes, shadows and blurs.
- Vectors: `setVectorNetworkAsync`. Individual layer failures produce a visible empty "(not imported)" frame (size, layout and position kept, so children survive) and a warning instead of aborting the import.
- Optional design-system output (color styles, text styles, variables, components) is off by default and implemented only where Figma's API is stable; there are no variants.
- Auto layout is applied where Figit inferred it; the toggle turns it off.

## UI

React 19, Tailwind 4, zustand. Figma theme variables with light and dark tokens, 4px spacing, 420 × 560 default window. Screens: Home (Upload / HTML code tabs, viewport presets, collapsed Advanced settings), Pages (ZIP picker), Processing (one overall progress scale below 100% until completion, real counts, details collapsed, Cancel with a bounded escape), Review (when auto-import is off), Done (summary and conversion report), Failed/Cancelled. State lives in `src/ui/store.ts`; effects in `src/ui/controller.ts`; the UI↔main transport in `src/ui/transport.ts` is the only code that touches `parent.postMessage`.

## Why URL import is omitted

Importing a live URL needs outbound network access from the plugin. The manifest declares none (`["none"]`), and the project rule is that outbound requests are opt-in and scoped. A URL fetch would also have to execute or approximate the page's JavaScript to match what a browser shows. Rather than ship a button that fails or weakens the network policy, URL import is not offered. Use the Chrome/Brave extension for live pages, or save the page and import the file.

## JavaScript is not executed

Pages are imported as authored HTML and CSS. Their scripts are removed, not run. Pages that build their layout with JavaScript import as their static markup. `scriptFallback` (on by default) only affects font selection for Bangla text; it does not execute anything.

## Build outputs

`pnpm build:figma` produces `apps/figma-plugin/dist/{manifest.json, code.js, ui.html}`. `ui.html` is a single file with the UI, the frame bundle (as a string for nonce injection) and gzip-compressed Noto fonts inlined; `code.js` is a single bundle with no runtime dependencies. `pnpm zip:figma` writes a deterministic ZIP and a `.sha256` to `apps/figma-plugin/artifacts/`.
