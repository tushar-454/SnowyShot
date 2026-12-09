# Testing

Run **pnpm check** for formatting, lint, type checking, Vitest, and dependency checks. Install a Playwright Chromium build and run these commands against the built extension.

    pnpm exec playwright install chromium
    pnpm build
    pnpm test:e2e
    pnpm test:offline
    pnpm test:visual
    pnpm benchmark

Playwright installs the unpacked build in fresh persistent profiles. The file permission is set with Chromium’s Extensions management action in that disposable profile. Set **SNOWY_BROWSER** to a browser executable to use it explicitly. Use **SNOWY_CDP_INSTALL=1** to install the unpacked build through DevTools in branded Chrome or Brave.

Set **SNOWY_HEADED=1** to run against the browser’s desktop window. Brave’s viewport pixel check has passed in an individual headed run and failed in other runs. Check the actual, reference and difference attachments when it fails.

The offline suite loads local CSS, JavaScript, PNG, SVG and Bangla fonts with HTTP(S) requests blocked. It reads back native Kiwi data and clipboard HTML and checks archive round-tripping. Pixelmatch measures viewport screenshot fidelity only. See [Implementation](IMPLEMENTATION.md) for observed measurements.

## Firefox extension package

Install desktop Firefox 153 or later and run these commands. Set `SNOWY_FIREFOX` to select a Firefox executable, or `SNOWY_FIREFOX_ZIP` to select a specific package.

    pnpm zip:firefox
    pnpm test:firefox

The tests temporarily install the release ZIP in stock Firefox through WebDriver BiDi in a disposable profile. Test-only browser automation invokes the real toolbar action, exercises local file access and the folder picker, reads Firefox’s clipboard, and checks screenshot geometry and masking. BiDi supplies local files with directory-relative paths for the picker test. OS-native folder dialog interaction is a manual check.

## Engine fidelity and coverage

The **fidelity** Playwright project bundles the real engine for a page and converts a deterministic stress page (`tests/fixtures/stress/`) in Chromium without the extension toolbar. It decodes the Kiwi bytes and asserts the coverage audit (99% floor, 100% measured), layout boxes within 2 px, text, fonts, image fills, vectors, auto layout against absolute layout, effects, masked sensitive fields, pseudo text, hidden content, shadow DOM and iframes, and a 10,000-element page.

    SNOWY_BROWSER=/usr/bin/google-chrome pnpm exec playwright test --project fidelity
    SNOWY_DUMP=/tmp/stress.json pnpm exec playwright test --project fidelity

`SNOWY_DUMP` writes the scene, audit report and decoded nodes for inspection. Pure helpers (masking, generated content, colour and filter parsing, coverage report, geometry, trace paths) have Vitest tests in `tests/unit/engine-*.test.ts`. See [Engine audit](ENGINE_AUDIT.md) for the baseline and remaining issues. These tests check what the engine produced, not how Figma paints it.

## Actual Figma paste

1. Load the unpacked build and enable file access. Open the bundled fixture and copy the full-page capture.
2. Paste into a Figma Design document. Inspect the layer tree, confirm native frames and edit English and Bangla text in place.
3. Compare images, vectors, gradients and shadows to the fixture. Check that the action row has real Figma auto layout.
4. Repeat with two selected cards, an imported archive, and the large benchmark fixture. Record Figma platform, browser version, widths and visual differences.

## Manual browser checks

In Chrome open chrome://extensions. In Brave open brave://extensions. Enable Developer mode, load the unpacked build, invoke the browser action on a localhost or HTTPS page, and confirm the toolbar opens. Toggle local file access off and on. Test local conversion, region screenshots, device restoration, and download-permission denial.
