# SnowyShot

**The offline-first web toolkit for Figma.** SnowyShot captures rendered webpages as Figma layers and provides design inspection, screenshots, and asset tools. It runs locally and requires no SnowyShot account.

## Install

Use Node.js 24 LTS and the pnpm version pinned in package.json.

    pnpm install
    pnpm build

The [latest release](https://github.com/tushar-454/SnowyShot/releases/latest) includes a ZIP for each browser and a shared `SHA256SUMS.txt`. Each push to `main` that passes CI publishes a release tagged `v<version>-build.<n>`.

- **Chromium** · Unzip `snowyshot-<version>-chrome.zip`. Open `chrome://extensions` or `brave://extensions`, enable **Developer mode**, and choose **Load unpacked**. When building locally with **pnpm build**, select `apps/extension/.output/chrome-mv3`. Use **pnpm dev** to rebuild during development and **pnpm zip** to package it.
- **Desktop Firefox 153+** · For normal installation, download the signed `snowyshot-<version>-firefox.xpi` if the release includes it. Open `about:addons`, click the gear, and choose **Install Add-on From File** to select the XPI.
- **Firefox temporary testing** · Firefox reports “could not be installed because it has not been verified” if you open the unsigned ZIP through the regular installer. Instead, open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on**, and select `snowyshot-<version>-firefox.zip`. It loads until Firefox restarts. Run **pnpm zip:firefox** to create the ZIP locally, or **pnpm build:firefox** to load `apps/extension/.output/firefox-mv3/manifest.json` temporarily. **pnpm dev:firefox** starts the WXT development build.

Set the release version in the root `package.json`. The extension manifest, extension ZIP, GitHub release tag, and Figma plugin build ID and ZIP all use that version.

## SnowyShot for Figma (plugin)

A native Figma plugin imports a local `index.html`, website ZIP, pasted HTML or `.snowyshot` archive as editable layers. It runs offline inside Figma with no extension, clipboard, server or account, and declares no network access.

    pnpm build:figma

In Figma Desktop choose **Plugins → Development → Import plugin from manifest…** and select **apps/figma-plugin/dist/manifest.json**. Drop an HTML file onto the plugin. Page scripts are removed rather than executed. URL import is not offered because the plugin has no network access. See [Architecture](docs/FIGMA_PLUGIN_ARCHITECTURE.md), [Testing](docs/FIGMA_PLUGIN_TESTING.md) (including what is not verified in real Figma) and [Release](docs/FIGMA_PLUGIN_RELEASE.md).

## Capture an offline local page

1. Enable **Allow access to file URLs** in the Chromium extension’s **Details**, or **Access local files on your computer** under SnowyShot’s **Permissions and data** in Firefox’s `about:addons`.
2. Open your HTML file directly in the browser. You can use [the bundled fixture](tests/fixtures/offline/index.html).
3. Open SnowyShot. The floating bar appears at the bottom of the page. Click **Full page** to capture everything in one click, or click **Custom** and then an element. Shift+click several elements and finish with **Capture (n)**.
4. Once SnowyShot reports **Copied to Figma**, paste into a Figma Design document. If automatic copying fails, use **Copy to Figma**. Open **Capture details** to review conversion warnings.
5. To keep a portable copy, choose **More tools → Last capture details → Save**. Open the file later in **Settings → Capture library**.

Capture works offline. Figma may need its own connectivity and fonts.

When Firefox blocks a linked stylesheet, image, or font, use **More tools → Choose page folder**. Select the folder containing the HTML file and capture again. SnowyShot keeps the selected asset references until the page changes or the toolbar closes.

| Tool                  | Workflow                                                                                                                             |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Figma                 | Capture the page, a selected element, or multiple elements. Copy native Kiwi data or save a portable archive.                        |
| Inspect and Measure   | Inspect computed CSS, dimensions, margins, padding, and gaps. Click a reference and hover another element to measure edge distances. |
| Assets and Typography | Search image, SVG and font sources, copy URLs, preview available assets or export a ZIP.                                             |
| Color and Contrast    | Sample pixels or element styles, extract a palette, and check WCAG contrast thresholds.                                              |
| Responsive            | Set a preset or custom viewport and DPR. Capture at that size or restore the original view.                                          |
| Screenshot            | Capture the viewport, full page, region, or element. Save PNG, JPEG, or WebP. Copy PNG on secure origins.                            |
| Media                 | Play the page’s video or audio and download supported direct sources with the browser’s download manager.                            |
| Settings              | Set theme, toolbar visibility, shortcuts, local history, screenshot preferences, and backups.                                        |

## Permissions

| Permission              | Purpose                                                                                              |
| ----------------------- | ---------------------------------------------------------------------------------------------------- |
| activeTab and scripting | Start the toolbar in the tab where the user invokes it.                                              |
| file:///*               | Read local pages and scoped assets after the user enables file access.                               |
| clipboardWrite          | Copy designs, screenshots, CSS and asset URLs.                                                       |
| storage                 | Keep settings and short-lived browser operation state.                                               |
| debugger                | Chromium permission for native screenshot capture and reading permitted loaded local file resources. |
| downloads               | Optional permission for direct media downloads and browser-managed progress and cancellation.        |

## Development

| Command                                                                   | Purpose                                                   |
| ------------------------------------------------------------------------- | --------------------------------------------------------- |
| pnpm dev, pnpm build, pnpm zip                                            | Develop, build, and package the MV3 extension.            |
| pnpm dev:firefox, pnpm build:firefox, pnpm zip:firefox, pnpm test:firefox | Develop, build, package, and test the Firefox extension.  |
| pnpm lint, pnpm lint:fix, pnpm format, pnpm format:check, pnpm typecheck  | Static checks and formatting.                             |
| pnpm test, pnpm test:unit, pnpm test:integration                          | Run Vitest suites.                                        |
| pnpm test:e2e, pnpm test:offline, pnpm test:visual, pnpm benchmark        | Run Playwright against the unpacked build.                |
| pnpm check, pnpm clean                                                    | Run local code gates or remove generated files.           |
| pnpm dev:figma, build:figma, zip:figma, typecheck:figma                   | Develop, build, package and type-check the Figma plugin.  |
| pnpm test:figma, test:figma:e2e, test:figma:offline, test:figma:visual    | Figma plugin unit, browser, offline and visual suites.    |
| pnpm benchmark:figma, build:all, test:all                                 | Plugin benchmark; build or test the extension and plugin. |

Run **pnpm exec playwright install chromium** before browser tests. See [Testing](docs/TESTING.md), [Release](docs/RELEASE.md), and [Implementation](docs/IMPLEMENTATION.md) for the verification matrix and observed results.

If the toolbar cannot start, check that the tab is a normal webpage or a permitted file. Browser settings and add-on stores restrict injection. To capture lazy content, scroll through the page before starting a screenshot. See [Known limitations](docs/KNOWN_LIMITATIONS.md) and [Conversion support](docs/CONVERSION_SUPPORT.md) for details.

SnowyShot is distributed under the [MIT license](LICENSE). See [Third-party notices](THIRD_PARTY_NOTICES.md) for Figit and other acknowledgments, and [Contributing](CONTRIBUTING.md) for the development workflow.
