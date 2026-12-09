# Implementation record

## Foundation

- Inspected Figit at `859efea`, Builder.io at `2b24434` and dynCode at `a433b46`. Each source repository uses MIT.
- Figit exposes a single/multiple frame converter, custom font and image loaders, classification, and guarded auto-layout inference. Its default loaders fetch from jsDelivr and from the image URL. SnowyEngine supplies both loaders.
- Builder.io's converter is centered on a plugin-oriented layer model. Its measured text and geometry approach informs the live DOM strategy. No Builder.io runtime is bundled.
- dynCode uses user-initiated injection, a clipboard event fallback, and canvas as an asset fallback. SnowyShot adopts the injection and canvas techniques and uses its own local-first resource policy. No general resource proxy is used.
- The workspace initially exposed a read-only empty `.git` directory. It was initialized locally through the approved Git operation.
- Node 24.20.0, pnpm 12.21.0, Chrome 158.0.8127.107 and Brave 158.1.100.59 are available.

## Implementation

- First browser integration includes an isolated floating toolbar, popup, settings, typed messaging, local library and archive validation.
- The Figit package performs measured text layout, native vector and frame conversion, guarded flex auto layout, and the initial Kiwi encoding. SnowyEngine supplies bounded resources and font metrics, enriches image fills, fixes numeric sibling ordering for lexicographic sorting, and validates the final layer tree before encoding.
- Inspected Builder.io's published converter package 0.0.3 for text range bounds, rendered image selection, styles, and SVG handling. The live DOM and currentSrc techniques are used independently.
- Chromium requires `debugger` at install time. The service worker attaches only for user-triggered operations that need it.

## Implemented design and browser features

- SnowyEngine is the only conversion implementation. The core uses Figit with live DOM geometry and computed styles, private-field filtering, scoped source loading, simple vector handling, targeted raster fills, guarded flex auto layout and normalized layer validation.
- Added the isolated toolbar, native HTML clipboard, popup, device controls, inspectors, CSS and token export, palette and contrast tools, screenshot previews and exports, cached asset and direct media tools, and settings import and export.
- Added a file URL host declaration that stays gated by the browser’s file access switch. HTTP(S) injection uses activeTab and does not request standing host access. Chromium requires the debugger permission for CDP. Sessions are attached to a specific tab on demand and restored after screenshots or emulation.
- Offline conversion uses bare file URLs, locally packaged font fallbacks, and resource access from Chromium’s loaded local page. A font that Chromium blocks in the page can be read by the extension only when a loaded local stylesheet references it. No runtime dependency is loaded from a CDN.
- Added opt-in Dexie history, SHA-256 payload deduplication, and a stored ZIP archive with a normalized layer graph and native design bytes. Imports run in a bundled worker with size, integrity and schema checks.
- The extension uses React 19.3.1, WXT 0.21.5, Vite 8.4.1, TypeScript 6.0.3, Tailwind 4.3.5, Zustand 5.1.0, Lucide React 1.88.0, Dexie 4.4.7, Zod 4.6.7, Culori 4.0.2, JSZip 3.10.2 and the pinned Figit packages. Node and pnpm are shown in the foundation record. Vitest 5.1.2 and Playwright 1.65.2 run the automated tests.

## Remaining acceptance work

- Actual Figma Design paste and fidelity still need an accessible Figma editor. The browser gates inspect Kiwi node data and actual clipboard HTML. They cannot establish destination rendering or future clipboard compatibility.
- Known rendering gaps include CSS-generated content, inaccessible source trees, complex masking and font differences. The support table describes the approximations.
- Portable archives currently omit thumbnails and font binaries. Font metadata is recorded. Media support is limited to permitted direct sources, data URLs and accessible blobs.
- Git was initialized locally with workspace approval. No remote release actions have been taken.

## Measured verification

The frozen pnpm installation, Prettier, ESLint, strict build and browser test type checks, Knip, and the production dependency audit completed successfully. Vitest passed four unit tests and two integration tests. The archive tests check preservation of native Kiwi and Unicode text and rejection of malformed ZIP data.

Google Chrome 158.0.8127.107 passed seven Playwright tests, including the actual toolbar action on localhost, file permission denial, theme persistence, single- and multi-element captures, asset discovery, screenshot modes, responsive restoration, cancellation, offline capture and the pixel comparison. The offline test uses a real file URL while Chromium is offline, blocks external HTTP(S), and observes zero HTTP(S) requests in the fixture. It verifies a resolved page font, editable text node data, images, vector geometry, auto layout, open shadow and same-origin frame content, native clipboard HTML readback, Dexie history, and archive reimport.

Brave 158.1.100.59 passed the E2E and offline checks in the packaged headless run. The viewport pixel comparison passed in individual headed and headless runs but failed in repeated runs. The lower viewport sometimes repeated a strip from the top of the page. The visual gate remains open in Brave. The strict pixel threshold is the same in both modes.

One sequential Chrome benchmark on the packaged build used a fixed local fixture and no network. Times span capture analysis through final native encoding. The fixture contains three unique embedded image assets totaling 20,994 bytes. Output sizes refer to native Kiwi data.

| Fixture | DOM elements | Native layers |     Time | Kiwi bytes |
| ------- | -----------: | ------------: | -------: | ---------: |
| Small   |           63 |            83 |   477 ms |     57,178 |
| Medium  |          388 |           538 | 1,139 ms |     62,061 |
| Large   |        1,538 |         2,148 | 2,780 ms |     76,222 |
| Complex |           73 |            83 |   360 ms |     57,171 |

The production build is in **apps/extension/.output/chrome-mv3**. The distribution is **apps/extension/.output/snowyshot-0.1.0-chrome.zip**. All 26 ZIP entries match the unpacked build byte for byte. The ZIP is 2,092,911 bytes and its SHA-256 is bd068bd11d2cec64c33eef17b288396081e40426e36de30b7457ee86ae9f2080. The toolbar’s 1.40 MB uncompressed script is injected on invocation. The complete artifact includes the conversion schema and fallback fonts.

## Figma plugin phase

`apps/figma-plugin` adds a native Figma plugin over the same engine. The engine gained `toNativeScene` and `convert({ includeFields: true })`; the extension is unchanged. Details, results and unverified items are in [FIGMA_PLUGIN_IMPLEMENTATION.md](FIGMA_PLUGIN_IMPLEMENTATION.md). Verification ran against a mock Figma API; Figma Desktop verification remains open.

### Figma plugin reliability pass

Import hang, progress and cancel defects were fixed in the plugin. The shared engine gained an aggregated warning for skipped invisible elements and coordinate clamping in `toNativeScene`. Extension regression after the engine change: `pnpm check` (191 tests), `pnpm build:extension`, `pnpm test:e2e` 4/4 and `pnpm test:offline` 1/1, run with `SNOWY_BROWSER=/usr/bin/google-chrome SNOWY_CDP_INSTALL=1` (branded Chrome 158 ignores `--load-extension`). Figma Desktop verification is pending. See [FIGMA_PLUGIN_RELIABILITY.md](FIGMA_PLUGIN_RELIABILITY.md).

## Viewport screenshot verification

The first GitHub Actions visual run on Chrome for Testing 159.0.8154.6 reported 11,631 differing pixels. A local run on the same browser reproduced a strip from the top of the page repeated at the bottom of the exported viewport. Standard viewport capture now uses Chromium’s active-tab screenshot API first. Device emulation still uses the debugger first.

The visual test invokes the browser action to grant `activeTab` and hides the password field only while taking the reference image. The extension masks the field during export and restores it afterward. The 0.1% pixel tolerance is unchanged. CI uploads the reference, export and difference images if the comparison fails.

## Browser extension UX pass

- **Discovery.** Audited the popup, rail, selection handlers, tool panels, settings and browser services. Re-ran the original build and all six Chrome interaction, offline and visual tests. The default Playwright browser was absent locally. Installed Chrome ran via the existing CDP install path.
- **Tool workflows.** Connected single-element selection to capture, added automatic native clipboard output and a retry on failure, and made screenshot output configurable. Inspectors show essentials on hover. Measurement keeps a reusable reference. Color sampling copies the selected format. Asset downloads remain available from each row. Responsive presets apply immediately.
- **Toolbar and popup.** Added direct capture actions, split controls, compact quick actions and assignable commands. A pinned inspector element can feed capture and screenshot actions. The rail remains draggable and collapsible in the existing Shadow DOM.
- **Preferences and feedback.** Extended the version-one settings schema with defaults and retained preference imports. Added output status and clipboard recovery. Kept screenshot and asset payloads ephemeral except for explicit saves and opt-in history.
- **Visual polish.** Reviewed screenshots of packaged browser surfaces. Long asset URLs had pushed controls out of view in the asset panel. The panel uses a bounded grid track and keeps row actions visible. Both themes retain the original palette.
- **Reliability and delivery.** See [Browser extension UX audit](BROWSER_EXTENSION_UX.md) for measured workflows, test boundaries and remaining manual checks.

The UX pass production build is **apps/extension/.output/chrome-mv3**. The updated **apps/extension/.output/snowyshot-0.1.0-chrome.zip** is 2,089,188 bytes, and all 26 ZIP files match the unpacked build byte for byte. Its SHA-256 is `0a66dd2bc99fc3cdb6e47d7aff5de356cd6852ebf4348f967ec03047c42ec03b`.

The final `pnpm check` passed formatting, ESLint, TypeScript, 192 Vitest tests and Knip. The packaged build passed all 11 Playwright checks in Chrome 158.0.8127.107 and Brave 158.1.100.59. Each run covered seven interaction tests, two offline tests and two visual tests. The packaged app captures were reviewed for light and dark themes, a 390-pixel browser viewport, 125% browser zoom, an edge-positioned toolbar, long asset URLs, measurement overlays and success and recovery states. The rail keeps Close and Collapse visible when the tool list scrolls.

Local evidence is in `test-results/extension-ux-chrome/` and `test-results/extension-ux-brave/`, including `run.log` and UI screenshots. Offline evidence includes a self-contained file, the bundled file fixture with local CSS, images and fonts, and a localhost document captured after going offline. Actual Figma Design paste, native OS EyeDropper selection and platform browser prompt appearance remain manual verification items.

## Editable capture fidelity

- SnowyEngine clears Figit’s synthetic white capture fill. The wrapper stays transparent for element selections and pages without an authored canvas background. Full-page capture promotes a propagated body background to the wrapper once, including over the body margin. An authored sRGB solid `html` background remains behind the body. Other root canvas paints can be omitted or approximated and produce a warning.
- CSS blur and backdrop blur are carried as native Kiwi effects, including for images and text-bearing elements. A selected glass panel can blur the layers available behind it in Figma. Capture the common container to include neighboring glows from the webpage.
- Empty, absolutely positioned pseudo-elements with simple solid fills or borders can become editable decorative layers. The converter reads computed styles without changing the page. Unsupported generated content continues to produce a capture warning.
- The shared [local fidelity fixture](../tests/fixtures/offline/fidelity.html) models the white-wrapper, missing-glow and missing-dot regressions. The offline browser test saves a source screenshot and the captured `.snowyshot` archives for panel, container and page checks in `test-results/extension-fidelity-evidence/`.

`pnpm check` passed with 192 tests, and `pnpm build:extension` succeeded. Chrome 158.0.8127.107 passed all 12 packaged Playwright checks across Chromium, offline and visual projects using the CDP installation harness. The new fixture confirmed the decoded Kiwi fills, native effects, editable layers and paint order without outbound requests. Paste and rendering in real Figma Design remain unverified.

## Section names and editable blur

- Extension capture frames use the selected section’s accessible label, first visible heading, readable ID or semantic tag, in that order. They add `(SnowyShot — hostname)` to the frame name and use `Local file` for local pages. Full-page and responsive captures use the document title. History and download filenames use the plain title. The version 1 archive format continues to store names through its existing fields.
- Element capture wrappers let effects paint beyond the selected box. Authored overflow clipping and full-page viewport clipping still apply. A section selection includes the layers inside that selection, and the capture details suggest selecting the surrounding container when its generated glow is outside the selection.
- The One Little Web Backlink Samples banner uses two absolutely positioned pseudo-elements on a transparent host, each with `z-index: -1`, a box shadow and CSS foreground blur. The old packaged extension omitted both editable glows. The converter now places those decorations below the panel and applies native Layer Blur to a frame containing each editable shape and its native drop shadow. Complex generated paint can use a local image fill inside an editable blur layer, as covered by the fixture’s gradient glow.
- Uniform blurs in the same CSS chain combine using Gaussian variance. Glass keeps the captured paint and paint order behind it. An otherwise unpainted glass shape gets a 0.1% fill so its native Background Blur can render. Mixed chains and nested backdrop effects can differ from CSS. A single layer with both CSS blur types keeps foreground blur and emits a warning.

Live Chrome captures of the original and rebuilt extensions are in `test-results/blur-live/`, with source screenshots, `.snowyshot` files and decoded Kiwi logs. The rebuilt capture named the banner from its heading, disabled wrapper clipping and stored native blur radii of 100 and 400 with editable shadow shapes under the effects. The inner-panel capture excluded both glows and reported that the surrounding container has decorative blur. The radius mapping follows Figit’s existing convention. Visual falloff and paste behavior in real Figma Design remain unverified pending a Design session.

Verification passed `pnpm check` with 248 tests, Chromium and Firefox builds, 20 Chromium checks, 2 extension visual checks, 3 offline checks, 15 fidelity checks and 2 packaged Firefox checks. The offline regression asserts the raw Kiwi effects, including the clear glass fill and the two shadowed glows. The Figma plugin verification used the mock API.

## Floating toolbar and engine fidelity phase

Plan: [superpowers/plans/2026-12-09-floating-toolbar-and-engine-fidelity.md](superpowers/plans/2026-12-09-floating-toolbar-and-engine-fidelity.md). Two streams ran in isolated worktrees and were merged by patch.

- **Toolbar.** The vertical rail is replaced by a bottom-centre floating bar (logo tile, seven tools, more-tools menu with toggles) modelled on the reference video, with SnowyShot's own branding. Full page is one click, Custom element is two (tool, element) and copies automatically. Responsive uses a sandboxed page snapshot in a device frame, Asset grabber, Font inspect and Measure are popovers and overlays, and Screenshot opens a local preview tab with Copy to Figma, Download PNG and Download PDF (self-written encoder, no dependency). Inspect CSS, Typography, Color, Contrast, Media, design tokens and Settings live in the more-tools menu. `zustand` was removed as unused. See [BROWSER_EXTENSION_UX.md](BROWSER_EXTENSION_UX.md).
- **Engine.** A coverage auditor now maps every visibly rendered element to produced nodes and compares layer boxes with the browser. On the stress page the unmodified engine represented 97.5% of 2,477 eligible elements (62 missing); after the fixes it represents 100% of 2,478 with 0 boxes beyond 2 px. Form controls are captured with sensitive fields masked, pseudo-element content and list markers become text, lazy images load, hidden content is kept as hidden layers, and effects Figma cannot express fall back to local rasters or labelled placeholders. See [ENGINE_AUDIT.md](ENGINE_AUDIT.md) and [CONVERSION_SUPPORT.md](CONVERSION_SUPPORT.md). `PRIVACY.md` describes what is now copied.
- **Limits.** The element cap is 60,000 and Figit's converter does not yield, so a page near the cap can block its tab for a minute; select a smaller region for pages that large. Throughput is roughly the baseline (about 12 s for a 10,001-element page). Raster fallbacks are not editable. Native rotation was not attempted.

Verification on the merged tree, installed Chrome 158 via `SNOWY_BROWSER=/usr/bin/google-chrome SNOWY_CDP_INSTALL=1`: `pnpm check` (244 unit tests, Knip clean), `pnpm build`, `test:e2e` 7/7, `test:offline` 3/3, `test:visual` 2/2, fidelity project 15/15, `test:figma` 182, `test:figma:e2e` 17/17, `test:figma:offline` 3/3, `test:figma:visual` 17/17. The Figma plugin projects run against the repo's Figma mock. Pasting into Figma Design, native EyeDropper sampling and rendering of raster fills, per-side strokes, truncation and blend modes in Figma remain manual checks.

## Direct activation and toolbar polish phase

- **No popup.** The popup entrypoint, its styles and the `tab.action` message are removed. The manifest declares `action` with only a title, and `chrome.action.onClicked` injects and shows the floating toolbar in one click. A shortcut shares the same `launch()` path. Restricted pages set a `!` badge and an explanatory tooltip instead of throwing. See [BROWSER_EXTENSION_UX.md](BROWSER_EXTENSION_UX.md#activation-and-lifecycle).
- **Real teardown.** Hide toolbar is replaced by **Close extension**. `mount-toolbar.tsx` keeps a singleton so repeat activations reuse state, and `destroy()` unmounts the React root and removes the host and listeners. The toolbar plays a 200 ms exit (instant with reduced motion) and a re-click mid-exit cancels the close. The background retries injection once to cover the toolbar finishing its close between injection and message.
- **Tool visibility animation.** Tools render in persistent width-animated slots (220 ms, transform and opacity, no dependency). The bar stays centred and the More menu is repositioned imperatively from a `ResizeObserver`, so it tracks the bar every frame. Visibility writes are optimistic and serialized so rapid toggles never drop one and never flicker from storage echoes. `prefers-reduced-motion` removes every transition.
- **Logo link.** The logo is an anchor to the author's GitHub profile with a drag threshold so drags do not follow it.
- **Navigation.** Same-document navigation (Navigation API, push and traverse only) releases active tools.

Verification on installed Chrome 158 via `SNOWY_BROWSER=/usr/bin/google-chrome SNOWY_CDP_INSTALL=1`: `pnpm check` (244 unit tests, Knip clean), `pnpm build`, chromium project 19/19 (7 existing, 12 in the new `lifecycle.spec.ts`: direct activation and no duplicates, close cleanup and clean reopen, closing during capture and responsive mode, rapid toggling and persistence, width animation sampled per frame with centring and menu anchoring, reduced motion, GitHub link by click, keyboard and drag, roving focus over visible tools only, restricted-page badge and recovery, same-document navigation and reload, per-tab independence, animated close timing, mounted-toolbar probe), `test:offline` 3/3, `test:visual` 2/2, fidelity 15/15, `test:figma` 182, and the Figma e2e/offline/visual projects 17/17, 3/3 and 17/17. The Figma plugin projects run against the repo's Figma mock. Frames of the hide, show and close transitions were captured at 8% animation speed and reviewed.

Test-harness note: Chrome's `Extensions.triggerAction` hook intermittently drops a click made right after a tab opens (the extension's `onClicked` never fires, confirmed from the service worker log), so `activateBrowserAction` re-sends until the click shows an effect. This does not affect real icon clicks. The background probes for a live toolbar before injecting, so the shortcut (`toggle`) opens a fresh page and only closes a toolbar that is already running; the probe's premise is tested, but pressing the real Alt+Shift+S shortcut cannot be driven from Playwright. Unverified here: pressing the real keyboard shortcut, a physical click on the pinned toolbar icon, a real Chrome Web Store install, and pasting into Figma Design.

## 1.1.0 release version

The root `package.json` supplies the version for the browser manifest, the extension ZIP, and the Figma plugin build ID and ZIP. The GitHub Actions upload selects the exact ZIP for that version, and the release job uses its filename to derive the tag and title.

`pnpm build` and `pnpm zip` produced `apps/extension/.output/snowyshot-1.1.0-chrome.zip`. The archive has manifest version `1.1.0`, and its 27 files match the unpacked build byte for byte. The local ZIP's SHA-256 is `624bb65d4fba2794edad1206669dcd39881d2e582c59f485cc121a816a482da6`. The optional source ZIP also uses `1.1.0`.

## Firefox support

- WXT builds desktop Firefox MV3 and Chromium from the same extension and conversion pipeline. Firefox uses an event background page and active-tab screenshot capture. The folder picker accepts a user-selected directory in an extension page, passes bounded assets to the source document, and drops them on navigation or toolbar close.
- Firefox’s isolated content console can be read-only. SnowyEngine collects Figit console warnings where the method is writable and preserves conversion cleanup. The pinned Figit Kiwi patch normalizes `TextEncoder` output from Firefox’s content-script realm before writing it.
- The GitHub release job takes both version-matched ZIPs from validation and writes a checksum for each. Firefox’s unsigned ZIP is intended for temporary installation.
- `pnpm check` passed with 244 tests. Chrome 158.0.8127.107 passed all 25 extension browser, offline, and visual tests. Firefox ESR 153.8.0 passed both packaged add-on tests. They exercise offline file capture with and without the folder fallback, clipboard HTML, decoded Kiwi, archive round-trip, responsive capture, screenshot geometry at DPR 1 and 2, masking, and toolbar cleanup after navigation. BiDi supplies the folder selection in the tests. The OS-native folder dialog and paste into real Figma Design remain manual checks.
- Both local ZIPs matched their unpacked builds byte for byte. The release shell passed local checks for release creation, rerun uploads, checksum verification, and failure when the Firefox artifact is missing. The GitHub upload CLI was stubbed for these checks.
- The shared engine passed 182 Figma plugin tests and all 41 browser cases across the initial mock run and retry. The [Figma implementation record](FIGMA_PLUGIN_IMPLEMENTATION.md#shared-engine-regression-after-the-firefox-port) has the project breakdown.

| Local v1.1.0 ZIP              | SHA-256                                                            |
| ----------------------------- | ------------------------------------------------------------------ |
| `snowyshot-1.1.0-chrome.zip`  | `5535568a484999bd830bd3bb4dccf84c1ed5d45ca5c3b2e28d524de0d784f524` |
| `snowyshot-1.1.0-firefox.zip` | `058064b7b39b89fed8a72ca40ef95d21387e875170e33b6c7a20f9176f1da9ea` |

### Firefox signing

Firefox ESR 153.8.0 rejected permanent installation of the release ZIP with `ERROR_SIGNEDSTATE_REQUIRED` and accepted the same ZIP as a temporary add-on. Mozilla's `web-ext lint` 10.9.0 found zero errors and ten bundle warnings about dynamic evaluation and HTML assignments.

The manual signing workflow submits a tested release ZIP with the sources from its tag, verifies the returned XPI's payload, and attaches it with a checksum. The local workflow test stubbed the upload and checked that missing credentials, conflicting assets, missing signature metadata, and altered payloads are rejected. Live signing requires the maintainer's AMO credentials.

## Browser text wraps in Figma exports

The local Dinnerhaul notification wraps before `peppers` in Chrome. At a 1,280 px viewport, the old Kiwi export had a 283.75 × 45 px title layer with one baseline. Figit's fallback font metrics and wrap allowance put the full title on one line inside the two-line box.

SnowyEngine measures where eligible plain horizontal text wraps in the browser. The pinned Figit patch uses those breaks to produce one editable, fixed-width, auto-height text layer with matching paragraph, glyph and baseline data. Captured breaks remain when the layer is widened. Mixed inline styles, ambiguous geometry and truncation continue through their existing paths. The extension and plugin share the same conversion, and the archive version stays at 1.

Chrome 158.0.8127.107 reproduced the original wrap. The new Kiwi exports preserve `peppers` on line two with 22.5 px baseline spacing and the original 283.75 × 45 px title box in both layout modes. The local reference screenshot, payloads and decoded measurements are in `test-results/dinnerhaul-wrap/`. The offline notification fixture also covers a wider single-line title, normal line height, authored breaks, clamping and Unicode character offsets. Clipboard paste and widening in real Figma Design remain unverified.

`pnpm check` passed all 248 tests. Chromium and Firefox production builds succeeded. Chrome passed 20 extension browser checks, four offline checks, two visual checks and 16 engine fidelity checks. Firefox ESR 153.8.0 passed both packaged add-on checks. The [Figma implementation record](FIGMA_PLUGIN_IMPLEMENTATION.md#browser-text-wraps-in-native-imports) records the mock verification.

## Figma plugin parity and releases

The plugin reads engine output through `toNativeScene`, which carries a fixed list of Kiwi fields. Comparing the engine's output for the local Dinnerhaul page with that list showed the plugin dropping `textTruncation` and `maxLines`, so ellipsis and line-clamp text spilled out of its container in Figma while the extension kept it truncated. The adapter and importer now carry both. Layout constraints are also dropped and remain open. The details, the CSP hypothesis that was tested and rejected, and the test evidence are in the [Figma implementation record](FIGMA_PLUGIN_IMPLEMENTATION.md#parity-audit-with-the-extension-truncated-text-and-plugin-releases).

CI previously built, tested and released only the extension, so plugin updates never reached a release. It now runs the plugin's e2e and offline suites, packages `snowyshot-figma-plugin-<version>.zip` and attaches it to each GitHub Release. That workflow change has not run on GitHub. `pnpm check` passed 252 tests and the Figma Playwright projects passed against the mock; Figma Desktop was not available.
