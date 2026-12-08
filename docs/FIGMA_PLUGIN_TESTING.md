# SnowyShot for Figma: testing

Read the last section first: nothing here has run inside real Figma.

## What the tests are

| Layer              | Command                   | What runs                                                                                                                                                                            |
| ------------------ | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Static             | `pnpm typecheck:figma`    | Strict TS for the plugin (UI and main configs) and the test tree                                                                                                                     |
| Unit + integration | `pnpm test:figma`         | Vitest: policy, ZIP safety, message schemas, font manager, sanitizer, CSS, inputs, UI (jsdom + Testing Library), `ImportSession` against a mock `figma`, `.snowyshot` import         |
| Browser e2e        | `pnpm test:figma:e2e`     | Playwright + Chrome: the real `ui.html` in a null-origin sandboxed iframe, the real `code.js` against a mock `figma`; imports, security fixtures, input methods, cancel and rollback |
| Offline            | `pnpm test:figma:offline` | Manifest has no network or extra access; `code.js` uses no DOM/eval/network APIs; conversion with the network cut off                                                                |
| Visual             | `pnpm test:figma:visual`  | Scene-fidelity metric on six fixtures and UI screenshots with layout invariants (see below)                                                                                          |
| Benchmark          | `pnpm benchmark:figma`    | End-to-end timing through the UI and importer against the mock                                                                                                                       |

`pnpm test:all` runs everything, including the extension suites. Root commands that existed before (`pnpm test`, `pnpm build`, ...) keep their meaning.

## Running the browser suites

    pnpm exec playwright install chromium
    pnpm test:figma:e2e

If Playwright's Chromium is unavailable, point at an installed Chrome:

    SNOWY_BROWSER=/usr/bin/google-chrome SNOWY_NO_SANDBOX=1 pnpm test:figma:e2e

`SNOWY_NO_SANDBOX=1` is needed only where Chrome's sandbox is unavailable (containers). `SNOWY_SKIP_BUILD=1` skips the build that global setup performs; after editing the mock or harness, rebuild the harness first:

    cd apps/figma-plugin && pnpm exec vite build --config ../../tests/figma-plugin/harness/vite.config.ts

The extension's Playwright tests need `SNOWY_CDP_INSTALL=1` with branded Chrome (Chrome 158 ignores `--load-extension`).

## The harness

`tests/figma-plugin/harness/host.html` loads the built `ui.html` in a sandboxed iframe with no `allow-same-origin`, mirroring Figma's null-origin UI, and runs the built `code.js` in the page with `figma` replaced by `tests/figma-plugin/mocks/figma.ts`. A canary HTTP server records any outbound request; security specs fail if it is hit. The mock does no layout and no text shaping, it models Figma's vector-size rule, and it exposes gates (`fonts`, `vectors`) so cancel tests are deterministic.

## Security fixtures

`fixtures/malicious.html` tries inline and external scripts, event handlers, remote images, CSS `url()` and `@import`, `<meta refresh>`, forms, iframes, `javascript:` links and a canary beacon. Specs assert that nothing executes, the canary receives zero requests, and the import still produces layers. A separate spec loads a page with an unsanitized script into the render frame to show CSP and sandbox containment on their own. ZIP specs cover traversal, bombs, truncation and bad paths.

## Fidelity metric

For each fixture the page is imported with auto layout off, the layer tree the importer received is redrawn as HTML (`browser/replica.ts`), and that picture is compared with the original page using pixelmatch (threshold 0.1). Both sides use `font-family: sans-serif` so font substitution does not count. Threshold for a pass: 0.97 (`SNOWY_FIDELITY_MIN`). Artifacts go to `test-results/figma-fidelity/`.

This measures **scene geometry**: whether the layers handed to Figma, drawn faithfully, look like the page. It is not Figma's renderer and not a claim about Figma output.

## UI screenshots

`browser/ui.spec.ts` captures home, drag-over, code tab, input error, processing, cancelled, done (with and without warnings, long file name), failed, advanced and font mapping, and the ZIP page chooser at 340×460, 420×560 and 440×600 in light and dark, into `test-results/figma-ui/`. Each capture also asserts no horizontal overflow and no element outside the window. Screenshots are reviewed by eye; there is no golden-image comparison. Two layout defects found this way were fixed (report panel overlapping the action buttons at small sizes; truncated ZIP-picker description).

## Reliability tests

`integration/import-reliability.test.ts` and `browser/reliability.spec.ts` use mock options (`hangFonts`, `lateFonts`, `listFonts`, `throwOnCreate`, `hangVectors`) to model Figma promises that never settle, resolve late or reject. They show the plugin recovers from that behavior. They do not show real Figma behaves that way. See [FIGMA_PLUGIN_RELIABILITY.md](FIGMA_PLUGIN_RELIABILITY.md).

## What is not verified

- **Real Figma.** No test ran in Figma Desktop. Layer creation, font loading, `setVectorNetworkAsync` geometry, gradient transform handedness, text sizing with substituted fonts, auto-layout results and the actual UI sandbox behavior are asserted only against the mock or from the typings and docs.
- Figma's rendering of any imported design.
- Dark-mode appearance inside Figma's real theme variables (the harness sets the `figma-dark` class).
- Fidelity of auto layout (the metric turns it off).
- Pages whose layout depends on JavaScript.
- The original PeptoMemo "iOS Prototype v9" import and any hang timing in real Figma.

## Manual test in Figma Desktop

1. `pnpm install && pnpm build:figma`.
2. In Figma Desktop open a Design file. **Plugins → Development → Import plugin from manifest…** and choose `apps/figma-plugin/dist/manifest.json`.
3. Run **Plugins → Development → SnowyShot**.
4. Drag `tests/figma-plugin/fixtures/landing.html` onto the drop zone. Expect: progress, then "Added to the canvas", one selected frame, the viewport zoomed to it, text editable, no network prompts.
5. Repeat with `pricing.html`, `dashboard.html`, `form.html`, `dark.html` (enable Dark color scheme) and `offline.html` (Bangla text, inline SVG, base64 image).
6. Import a ZIP with several pages; choose two; expect two frames.
7. Import `malicious.html`; expect an import with warnings, no console network errors and nothing executed.
8. Start an import and press **Cancel**; expect nothing left on the page. Switch pages mid-import; expect output on the original page.
9. Toggle Auto layout, add a font mapping, import again and compare.
10. Hung-import check: import the page that stalled, press **Copy diagnostics** from the result, and note the step and timings.
11. Note differences from the browser rendering and add them to `docs/FIGMA_PLUGIN_IMPLEMENTATION.md`.
