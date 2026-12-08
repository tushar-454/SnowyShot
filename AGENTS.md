# SnowyShot

- Keep one production conversion pipeline in `packages/snowy-engine`. Use Figit's converter and Kiwi encoder through SnowyEngine.
- Capture rendered content locally by default. Restrict access to user-activated tabs and permitted local resources. Keep outbound requests opt-in and scoped.
- Use strict TypeScript and validate IPC, resource URLs and archives at trust boundaries. Preserve cleanup after cancellation, partial failures and tab navigation.
- Keep dependencies local at runtime. Verify package exports and licenses before adding dependencies. Keep the pnpm lockfile current.
- Keep the extension independent of accounts, telemetry, hosted conversion, a companion Figma plugin, or remote code.
- Run `pnpm check`, then build and run browser and offline tests for extension behavior. Document any unverified Figma or browser criteria.
- Update `docs/IMPLEMENTATION.md` after each phase and retain evidence for release claims.
