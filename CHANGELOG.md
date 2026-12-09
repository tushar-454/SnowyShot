# Changelog

## Unreleased

- Figma plugin: ellipsis and `-webkit-line-clamp` text stays truncated inside its container instead of spilling out, matching the extension.
- CI now builds, tests and attaches the Figma plugin ZIP to every GitHub Release.

## 1.1.0

- Added SnowyShot for Figma (`apps/figma-plugin`): offline import of HTML files, website ZIPs, pasted HTML and `.snowyshot` archives into native Figma layers through the shared SnowyEngine, with cancel and rollback, font fallback and mapping, and a compact light/dark UI. Not yet verified in Figma Desktop.
- Added `@snowyshot/engine/native` (`toNativeScene`) and `convert({ includeFields: true })` for the plugin's adapter.
- Added `dev:figma`, `build:figma`, `zip:figma`, `typecheck:figma`, `test:figma*`, `benchmark:figma`, `build:all` and `test:all`.
- Unified the extension and plugin release version in the root `package.json`.

## 0.1.0

- Added the Chromium MV3 extension and SnowyEngine’s local design capture pipeline.
- Added local-file onboarding, Fig Kiwi clipboard data, offline archives, and an optional capture library.
- Added design inspection, measurement, color tools, asset and media tools, screenshots, and device emulation.
- Added automated quality, offline, visual and distribution checks.
