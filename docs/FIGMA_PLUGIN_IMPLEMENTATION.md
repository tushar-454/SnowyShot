# SnowyShot for Figma: implementation record

Status: implemented and tested against a mock Figma API in Chrome. **Not verified in Figma Desktop.**

## Shared-engine blur follow-up

The shared engine keeps simple generated glows editable, including a foreground blur applied to the painted shape and its drop shadow together. The import regression checks those native effects in the mock Figma layer tree. Direct HTML imports continue to use the plugin’s viewport naming. Extension archives pass through the frame names stored in their Kiwi payloads.

`pnpm test:figma` passed with 182 tests. All 41 Playwright cases passed across the E2E, offline, visual and benchmark projects against the Figma mock. After normalizing the clear glass fill to 0.1%, the targeted native glass and glow regression passed again against a fresh plugin build.

## Decisions

- **One engine.** The plugin adds `toNativeScene` (`@snowyshot/engine/native`) and `convert({ includeFields: true })` to `packages/snowy-engine`; the Figma importer consumes that scene. No second converter exists. The extension's behavior and root commands are unchanged (extension e2e, offline and visual suites were re-run and passed with `SNOWY_CDP_INSTALL=1`).
- **Render in a sandboxed frame, not the plugin document.** Figma's UI iframe has a null origin, so a parent cannot read a same-document child. The engine bundle runs inside an `allow-scripts`, no-`allow-same-origin` frame under a nonce CSP and returns its result over a private `MessagePort`. The UI validates everything it receives.
- **Page scripts are never executed.** DOMPurify strips them. Only SnowyShot's own nonce-matched frame script runs.
- **URL import omitted.** The manifest declares `allowedDomains: ["none"]`. See the architecture doc. There is no URL button.
- **Dynamic page access.** `documentAccess: "dynamic-page"`, so async setters are used and the target page is captured when the import starts.
- **Auto-import by default**, with a review screen when disabled. Design-system outputs (color styles, text styles, variables, components) are off by default and variant-free.
- **Manifest `id`** is the placeholder `snowyshot-local-dev`, not a published ID. Acceptance by Figma Desktop is unverified.

## Checklist against the brief

| Item                                                                   | State                                                                                                                           |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| HTML upload and drag-drop                                              | Done; tested in browser harness                                                                                                 |
| Website ZIP with page picker                                           | Done; tested                                                                                                                    |
| Pasted HTML                                                            | Done; tested                                                                                                                    |
| `.snowyshot` archives                                                  | Done; tested through `ImportSession` (integration). No browser-level UI test                                                    |
| URL import                                                             | Deliberately omitted; documented                                                                                                |
| Offline, no network, no extension, clipboard or server                 | Done; canary server hit count asserted 0; manifest asserted                                                                     |
| Untrusted HTML: sanitize, sandbox, CSP, no eval                        | Done; hostile fixture and CSP-containment spec                                                                                  |
| Typed, job-scoped, chunked messaging; no `figma` in UI, no DOM in main | Done; forged and malformed message spec; `code.js` scanned for DOM/eval/network APIs                                            |
| Tracked output, cancel, rollback, original page                        | Done against the mock (gated cancel at fonts and vectors; failure at the final step)                                            |
| Fonts: match, fallback, mapping UI, Bangla                             | Done; matching verified against the mock font list only                                                                         |
| Optional styles, variables, components                                 | Implemented; unit/integration coverage only. No browser test                                                                    |
| Premium compact UI, light/dark, 4px grid                               | Done; screenshots reviewed at three sizes. Real Figma theme variables unverified                                                |
| Progress, cancel, summary, actionable errors                           | Done                                                                                                                            |
| Fidelity target about 98%                                              | Scene metric 97.8% to 99.9% on six fixtures (below). Not a Figma rendering measure                                              |
| Benchmarks                                                             | Done against the mock                                                                                                           |
| Docs                                                                   | This file, architecture, testing, release, plus README, ARCHITECTURE, AGENTS, CHANGELOG, PRIVACY, SECURITY, third-party notices |
| Real Figma verification                                                | **Not done**                                                                                                                    |

## Results (this machine: Node 24.20.0, Google Chrome via Playwright, Linux)

- `pnpm check` (format, lint, typecheck for extension, plugin and tests, Vitest, Knip): passed. Vitest: 12 files, 141 tests.
- Plugin Playwright, `playwright.figma.config.ts`: see the table below.
- Extension regression with `SNOWY_BROWSER=/usr/bin/google-chrome SNOWY_CDP_INSTALL=1`: e2e 4/4, offline 1/1, visual 1/1. The extension benchmark was not re-run.

### Scene fidelity (auto layout off, pixelmatch threshold 0.1, pass at 0.97)

| Fixture        | Similarity |
| -------------- | ---------: |
| landing.html   |     0.9964 |
| offline.html   |     0.9776 |
| pricing.html   |     0.9976 |
| dashboard.html |     0.9962 |
| form.html      |     0.9985 |
| dark.html      |     0.9993 |

This compares the importer's layer geometry, redrawn as HTML, with the page. It says nothing about how Figma draws those layers. The 98% target is therefore **not demonstrated** for real Figma output. The lowest score, `offline.html`, is the SVG fixture; see limitations.

### Benchmark (mock Figma, no layout or painting; one run, noisy)

| Case                | Layers | Wall time |
| ------------------- | -----: | --------: |
| landing.html        |     42 |     1.2 s |
| dashboard.html      |     75 |     1.5 s |
| 100 synthetic cards |    503 |     2.2 s |
| 400 synthetic cards |  2,003 |     4.9 s |

Raw output: `test-results/figma-benchmark/results.json`. Figma's own layer creation cost is not included.

### Build sizes

`code.js` 128 KB, `ui.html` 3.57 MB (React, the frame bundle and gzip-compressed Noto fonts inlined).

## Issues found and fixed during verification

- ZIP bombs were reported as "damaged" because fflate swallows callback errors; truncated archives were accepted; `../` paths from subdirectory pages were rejected; HTML renamed `.png` was accepted as an image; `.snowyshot` text came back empty (Kiwi `textData.characters`). All fixed with tests.
- Dark page backgrounds produced a white root frame. Fixed in the frame entry.
- Conversion report overlapped the action buttons at 340 px wide, and the ZIP picker description was truncated. Fixed after reviewing screenshots.

## Reliability pass (stalled font import)

Hung font loads, stale 100% progress, unrecoverable cancel, hidden failed subtrees, droppable terminal messages and silent script-built blank areas were fixed and tested against the mock. The original PeptoMemo page was not available and is **not reproduced**. Real-Figma verification is **pending**. Full record: [FIGMA_PLUGIN_RELIABILITY.md](FIGMA_PLUGIN_RELIABILITY.md).

## Shared engine regression after the Firefox port

`pnpm test:figma` passed all 182 tests. Chrome 158.0.8127.107 passed the mock Figma browser projects across the initial run and retry (17 end-to-end, 3 offline, 17 visual, 4 benchmark). The retry rebuilt the generated harness after a concurrent browser test cleared it. The plugin was exercised against the repository’s mock Figma API.

## Known limitations

- **Figit drops SVG shapes filled with `url(#gradient)`** and keeps `preserveAspectRatio="none"` SVGs at their viewBox size. This is why `offline.html` scores lowest. It is an engine limitation shared with the extension.
- Many boxes are flattened to rectangles by the converter, so frame counts are lower than the DOM suggests.
- Page JavaScript is not run; script-built layouts import as their static markup.
- Web fonts are not fetched. Text uses the page's font if Figma has it and a mapped or fallback font otherwise. Captured explicit breaks survive font substitution. Different metrics can introduce additional wraps in narrow layers.
- Individual layers that fail in the Plugin API become a visible empty "(not imported)" frame with a warning.
- Pages that build their layout with JavaScript are flagged "Added, but it may be incomplete"; scripts still do not run.

## Unverified (needs Figma Desktop)

Plugin loads from the manifest with the placeholder `id`; UI iframe sandbox behavior; font list and loading; `createImage`, `setVectorNetworkAsync` position and size; gradient transform handedness; text auto-resize with substituted fonts; auto layout output; viewport zoom and selection; clientStorage persistence; real theme variables. Steps are in [FIGMA_PLUGIN_TESTING.md](FIGMA_PLUGIN_TESTING.md). Verifying through the Figma MCP would modify a Figma account and was not done without permission.

## Running it

See [FIGMA_PLUGIN_TESTING.md](FIGMA_PLUGIN_TESTING.md) for commands and environment variables, and [FIGMA_PLUGIN_RELEASE.md](FIGMA_PLUGIN_RELEASE.md) for install and packaging.

## Editable capture fidelity

HTML imports inherit transparency, authored canvas fills, native blur and simple CSS decorations from SnowyEngine. The sandboxed renderer no longer adds its own solid light or dark fill. The Playwright import regression uses the same local fixture as the extension and checks the transparent root, both kinds of blur and four separately editable dots in the mock Figma layer tree. Visual verification of clipboard paste and plugin import on light and dark canvases in real Figma Design remains pending.

`pnpm test:figma` passed all 182 tests. Chrome 158.0.8127.107 passed all 41 Playwright checks across E2E, offline, visual and benchmark projects against the mock Figma API. The new transparency and blur regression also passed on the final package with decoration bounds checks.

## 1.1.0 release version

The plugin build ID and ZIP filename use the root `package.json` version. `pnpm zip:figma` produced `apps/figma-plugin/artifacts/snowyshot-figma-plugin-1.1.0.zip`. The five-file archive contains `1.1.0` build IDs in both the main and UI bundles, and its checksum matches the generated `.sha256` file.

The plugin test harness uses the mock Figma API in Chrome. Figma Desktop installation and import verification remain open.

## Browser text wraps in native imports

HTML imports and extension archives carry captured wrap positions as explicit breaks in one editable text layer. The native importer recognizes the newline and uses the existing fixed-width, auto-height behavior. The HTML browser regression checks the narrow and wide notification titles, and the archive regression checks that the line break reaches the mock Figma text node at the stored width. Real Figma font substitution, rendering and resizing remain unverified.

`pnpm test:figma` passed all 182 tests. Chrome 158.0.8127.107 passed 41 of 42 mock Playwright checks on the first run, including all offline, visual and benchmark cases. The hostile HTML test passed on rerun after its content assertion accounted for the captured line break. Its network, script and layer checks remain in place.

## Parity audit with the extension: truncated text and plugin releases

The extension and the plugin share SnowyEngine, but the plugin reads the result through `toNativeScene`. That adapter lists the Kiwi fields it carries, so anything the engine starts emitting is silently dropped in the plugin until it is added. An audit of the Kiwi output for the local Dinnerhaul page (scripts removed, as the plugin sees it) against the adapter found:

| Kiwi field                                   | Emitted for                                                                | Plugin before                                                                       | Now                                                       |
| -------------------------------------------- | -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `textTruncation: "ENDING"`, `maxLines`       | `text-overflow: ellipsis` and `-webkit-line-clamp` (12 layers on the page) | Dropped. A one-line ellipsis became `WIDTH_AND_HEIGHT` and spilled out of its card. | Carried as `truncation`; the importer truncates in Figma. |
| `horizontalConstraint`, `verticalConstraint` | Fixed and absolutely placed layers (132 on the page)                       | Dropped. Layers do not resize with their parent. Not changed here.                  | Open.                                                     |

The importer keeps an ellipsized one-liner at its container width with `textAutoResize: "NONE"` and `textTruncation: "ENDING"`. A line clamp uses `HEIGHT` with `maxLines`, so a wider fallback font cannot hide lines the browser showed. Ordinary single lines keep `WIDTH_AND_HEIGHT`. `.snowyshot` archives use the same adapter and get the same behavior. The Figma mock now records `textTruncation` and `maxLines`.

Regression tests: `tests/figma-plugin/integration/text-truncation.test.ts` (adapter and importer) and `HTML import keeps ellipsis and line-clamp text truncated inside its card` in `browser/import.spec.ts`, on `fixtures/truncation.html`. Against the previous source the browser test imported the ellipsized line at 441 px inside a 220 px card; it now stays at the card width.

**Release gap.** CI built, tested and published only the extension. The plugin's `dist/` and `artifacts/` are git-ignored, so a plugin install was whatever was last built on one machine: the checked-out ZIP was built before the two latest engine commits. CI now runs `test:figma:e2e` and `test:figma:offline`, runs `pnpm zip:figma`, checks the ZIP carries the release version, and attaches `snowyshot-figma-plugin-<version>.zip` to every GitHub Release with the extension ZIPs and in `SHA256SUMS.txt`. The workflow change has not run on GitHub yet.

**Checked and ruled out.** The plugin frame's CSP (`connect-src 'none'`, `img-src data:`) blocks the engine's `fetch(data:)` and its `blob:` image fallback: 35 CSP errors on the Dinnerhaul page. Allowing `data:` and `blob:` removed all 35 and changed nothing in the output (same 1,011 layers, 38 image fills and warnings), because the engine's canvas fallback already recovers those images. The CSP was left strict.

Verification, all against the mock Figma API: `pnpm check` passed (252 tests); `pnpm test:figma` passed 186 tests; Playwright passed e2e 19, offline 3, visual 17 and benchmark 4. The real Dinnerhaul and `index.html` pages import to completion in the mock harness in about 4 s and 1.5 s. **Not verified in real Figma Desktop:** truncation rendering, and the stall in [FIGMA_PLUGIN_RELIABILITY.md](FIGMA_PLUGIN_RELIABILITY.md), which still has not been reproduced.
