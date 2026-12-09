# SnowyShot for Figma: release

Nothing has been published. No push, no Figma Community submission, and no plugin ID has been requested.

## Build and package

    pnpm install
    pnpm build:figma        # apps/figma-plugin/dist/{manifest.json, code.js, ui.html, LICENSE.txt, THIRD-PARTY-LICENSES.txt}
    pnpm zip:figma          # apps/figma-plugin/artifacts/snowyshot-figma-plugin-<version>.zip and .sha256

The ZIP is deterministic (fixed timestamps, sorted entries). Record its SHA-256 from the `.sha256` file of the build you ship; the value changes with every source change, so none is quoted here. `pnpm build:all` builds the extension and the plugin; `pnpm test:all` runs every suite.

## CI release

Every push to `main` that passes CI attaches `snowyshot-figma-plugin-<version>.zip` to the GitHub Release `v<version>-build.<run>`, next to the extension ZIPs and in `SHA256SUMS.txt`. CI first runs `pnpm test:figma:e2e` and `pnpm test:figma:offline` and checks that the ZIP's `code.js` carries the release version. To update an installed plugin, download the newer ZIP, replace the folder contents and run the plugin again. The workflow change has not run on GitHub yet.

## Install for development (Figma Desktop)

1. Build as above.
2. Open a Design file in the Figma **desktop** app. Plugins can only be imported from a manifest there.
3. **Plugins → Development → Import plugin from manifest…**
4. Select `apps/figma-plugin/dist/manifest.json`.
5. Run it from **Plugins → Development → SnowyShot**.

Re-run `pnpm build:figma` after changes and relaunch the plugin; Figma reads `code.js` and `ui.html` on each launch. `pnpm dev:figma` rebuilds on change.

## Manifest

`manifest.json` has `"id": "snowyshot-local-dev"`. That is a placeholder for local development, **not** a published plugin ID. Figma assigns the real ID when the plugin is published from the desktop app; replace the field then. Whether Figma Desktop accepts the placeholder for local import has not been verified in this repository's environment (no Figma Desktop available); if it rejects it, create the plugin through **Plugins → Development → New plugin…** to get a local ID and put it in `apps/figma-plugin/manifest.json`.

Other fields: `api: "1.0.0"`, `editorType: ["figma"]`, `documentAccess: "dynamic-page"`, `networkAccess: { allowedDomains: ["none"] }`. No `permissions`, no `enableProposedApi`. These are checked by `offline.spec.ts`.

## Before a Community submission

- [ ] Run the manual steps in [FIGMA_PLUGIN_TESTING.md](FIGMA_PLUGIN_TESTING.md) in Figma Desktop and record observed results in [FIGMA_PLUGIN_IMPLEMENTATION.md](FIGMA_PLUGIN_IMPLEMENTATION.md).
- [ ] Confirm the UI sandbox, font loading, vector geometry, gradient orientation, text sizing and auto layout against real output.
- [ ] Obtain the plugin ID from Figma and update the manifest.
- [ ] Prepare the listing: name, tagline ("Import the web. Edit everything."), description, icon and cover art, and a privacy statement (no network, no accounts, no telemetry; see [PRIVACY.md](../PRIVACY.md)).
- [ ] Regenerate third-party notices (`pnpm licenses:generate`) and re-check licenses (DOMPurify is MPL-2.0 OR Apache-2.0; used here under Apache-2.0 terms alongside its notices).
- [ ] Re-run `pnpm check`, `pnpm test:all` and the ZIP; keep the evidence.

## Version and changelog

The plugin version lives in `apps/figma-plugin/package.json` and is used for the ZIP name. Record changes in [CHANGELOG.md](../CHANGELOG.md).
