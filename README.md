# SnowyShot

**The offline-first web toolkit for Figma.** SnowyShot captures rendered webpages as Figma layers and provides design inspection, screenshots, and asset tools. It runs locally and requires no SnowyShot account.

## Install

Use Node.js 24 LTS and the pnpm version pinned in package.json.

    pnpm install
    pnpm build

**Prebuilt zip:** download `snowyshot-<version>-chrome.zip` from the [latest release](https://github.com/tushar-454/SnowyShot/releases/latest), unzip it, then use **Load unpacked** on the unzipped folder (steps below). Every push to `main` that passes CI publishes a new release (tagged `v<version>-build.<n>`) from the `release` job in `.github/workflows/ci.yml`, with the tested zip and a `SHA256SUMS.txt`.

Open **Extensions** in Chrome (chrome://extensions) or Brave (brave://extensions). Enable **Developer mode**, choose **Load unpacked**, and select **apps/extension/.output/chrome-mv3**. Use **pnpm dev** for automatic rebuilding. Run **pnpm zip** to produce `apps/extension/.output/snowyshot-<version>-chrome.zip`.

Set the release version in the root `package.json`. The extension manifest, extension ZIP, GitHub release tag, and Figma plugin build ID and ZIP all use that version.

## SnowyShot for Figma (plugin)

A native Figma plugin imports a local `index.html`, website ZIP, pasted HTML or `.snowyshot` archive as editable layers. It runs offline inside Figma with no extension, clipboard, server or account, and declares no network access.

    pnpm build:figma

In Figma Desktop choose **Plugins → Development → Import plugin from manifest…** and select **apps/figma-plugin/dist/manifest.json**. Drop an HTML file onto the plugin. Page scripts are removed rather than executed. URL import is not offered because the plugin has no network access. See [Architecture](docs/FIGMA_PLUGIN_ARCHITECTURE.md), [Testing](docs/FIGMA_PLUGIN_TESTING.md) (including what is not verified in real Figma) and [Release](docs/FIGMA_PLUGIN_RELEASE.md).

## Capture an offline local page

1. Open the extension’s **Details** and enable **Allow access to file URLs**.
2. Open your HTML file directly in the browser. You can use [the bundled fixture](tests/fixtures/offline/index.html).
3. Open SnowyShot. The floating bar appears at the bottom of the page. Click **Full page** to capture everything in one click, or click **Custom** and then an element. Shift+click several elements and finish with **Capture (n)**.
4. Once SnowyShot reports **Copied to Figma**, paste into a Figma Design document. If automatic copying fails, use **Copy to Figma**. Open **Capture details** to review conversion warnings.
5. To keep a portable copy, choose **More tools → Last capture details → Save**. Open the file later in **Settings → Capture library**.

Capture works offline. Figma may need its own connectivity and fonts.

| Tool                  | Workflow                                                                                                                             |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Figma                 | Capture the page, a selected element, or multiple elements. Copy native Kiwi data or save a portable archive.                        |
| Inspect and Measure   | Inspect computed CSS, dimensions, margins, padding, and gaps. Click a reference and hover another element to measure edge distances. |
| Assets and Typography | Search image, SVG and font sources, copy URLs, preview available assets or export a ZIP.                                             |
| Color and Contrast    | Sample pixels or element styles, extract a palette, and check WCAG contrast thresholds.                                              |
| Responsive            | Set a preset or custom viewport and DPR. Capture at that size or restore the original view.                                          |
| Screenshot            | Capture the viewport, full page, region, or element. Save PNG, JPEG, or WebP. Copy PNG on secure origins.                            |
| Media                 | Play the page’s video or audio and download supported direct sources with Chromium’s download manager.                               |
| Settings              | Set theme, toolbar visibility, shortcuts, local history, screenshot preferences, and backups.                                        |

## Permissions

| Permission              | Purpose                                                                                                                               |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| activeTab and scripting | Start the toolbar in the tab where the user invokes it.                                                                               |
| file:///*               | Read local pages and scoped assets after the user enables file access.                                                                |
| clipboardWrite          | Copy designs, screenshots, CSS and asset URLs.                                                                                        |
| storage                 | Keep settings and short-lived browser operation state.                                                                                |
| debugger                | Capture screenshots, emulate a device, and access permitted loaded file resources. Chromium requires this permission at install time. |
| downloads               | Optional permission for direct media downloads and browser-managed progress and cancellation.                                         |

## Development

| Command                                                                  | Purpose                                                   |
| ------------------------------------------------------------------------ | --------------------------------------------------------- |
| pnpm dev, pnpm build, pnpm zip                                           | Develop, build, and package the MV3 extension.            |
| pnpm lint, pnpm lint:fix, pnpm format, pnpm format:check, pnpm typecheck | Static checks and formatting.                             |
| pnpm test, pnpm test:unit, pnpm test:integration                         | Run Vitest suites.                                        |
| pnpm test:e2e, pnpm test:offline, pnpm test:visual, pnpm benchmark       | Run Playwright against the unpacked build.                |
| pnpm check, pnpm clean                                                   | Run local code gates or remove generated files.           |
| pnpm dev:figma, build:figma, zip:figma, typecheck:figma                  | Develop, build, package and type-check the Figma plugin.  |
| pnpm test:figma, test:figma:e2e, test:figma:offline, test:figma:visual   | Figma plugin unit, browser, offline and visual suites.    |
| pnpm benchmark:figma, build:all, test:all                                | Plugin benchmark; build or test the extension and plugin. |

Run **pnpm exec playwright install chromium** before browser tests. See [Testing](docs/TESTING.md), [Release](docs/RELEASE.md), and [Implementation](docs/IMPLEMENTATION.md) for the verification matrix and observed results.

If the toolbar cannot start, check that the tab is a normal webpage or a permitted file. Chrome’s internal pages and the Web Store restrict injection. Close DevTools or competing debuggers for responsive mode. To capture lazy content, scroll through the page before starting a screenshot. See [Known limitations](docs/KNOWN_LIMITATIONS.md) and [Conversion support](docs/CONVERSION_SUPPORT.md) for details.

SnowyShot is distributed under the [MIT license](LICENSE). See [Third-party notices](THIRD_PARTY_NOTICES.md) for Figit and other acknowledgments, and [Contributing](CONTRIBUTING.md) for the development workflow.
