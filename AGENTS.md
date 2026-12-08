# SnowyShot

- Keep one production conversion pipeline in `packages/snowy-engine`. Use Figit's converter and Kiwi encoder through SnowyEngine.
- Capture rendered content locally by default. Restrict access to user-activated tabs and permitted local resources. Keep outbound requests opt-in and scoped.
- Use strict TypeScript and validate IPC, resource URLs and archives at trust boundaries. Preserve cleanup after cancellation, partial failures and tab navigation.
- Keep dependencies local at runtime. Verify package exports and licenses before adding dependencies. Keep the pnpm lockfile current.
- Keep the extension independent of accounts, telemetry, hosted conversion, a companion Figma plugin, or remote code. The Figma plugin (`apps/figma-plugin`) is a separate app that reuses `packages/snowy-engine`; the extension never depends on it.
- Figma plugin: keep `networkAccess.allowedDomains` as `["none"]`, treat uploaded HTML as untrusted (sanitize, render only in the sandboxed frame, never execute its scripts), validate every UI/main message, and keep imports cancellable with rollback. No `figma` global in UI code, no DOM in main-thread code.
- Run `pnpm check`, `pnpm test:figma` and the Figma Playwright projects for plugin changes. State plainly what ran against the mock rather than real Figma; see `docs/FIGMA_PLUGIN_TESTING.md`.
- Update `docs/FIGMA_PLUGIN_IMPLEMENTATION.md` as plugin work lands.
- Run `pnpm check`, then build and run browser and offline tests for extension behavior. Document any unverified Figma or browser criteria.
- Update `docs/IMPLEMENTATION.md` after each phase and retain evidence for release claims.
