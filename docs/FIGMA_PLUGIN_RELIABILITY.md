# SnowyShot for Figma: import reliability

Record of the reliability work after a first real-Figma import of a PeptoMemo "iOS Prototype v9" `index.html` stalled on **Loading Figma fonts** with a full progress bar. Native layers were already on the canvas, the root frame was 1440×900 and the phone preview area was blank.

**Status: the original page has not been reproduced.** It was not available. `~/Desktop/index.html` is a different page ("PDF Sheet Studio"). Everything below was verified against the Figma mock and synthetic fixtures. **No test has run in real Figma.** Real-Figma checks are pending (see the end of this file).

## What the code showed (confirmed by reading and by mock tests)

| #   | Finding                                                                                                                                                                                                                                                                               | Evidence                                                                                               |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| 1   | The 100% bar on "Loading Figma fonts" was a stale value. `transfer()` finished with `done = total`, then the controller entered the inserting phase without clearing it. The step list mapped an unknown stage to "Loading Figma fonts". Progress was per-stage but shown as overall. | Code; UI unit tests. This also means the UI had applied no `import.progress` from main at that moment. |
| 2   | No timeout or watchdog existed on the main thread. `loadFontAsync`, `listAvailableFontsAsync` and `setVectorNetworkAsync` can never settle in Figma and the typings document no timeout. One hung font in a batch blocked the job with no terminal message.                           | Against the old source, 15 of the 16 new reliability tests failed because the commit never completed.  |
| 3   | Cancel could wedge the UI. Cancel on a running job only set a flag. The UI disabled the button while "Cancelling" and had no escape if main never answered.                                                                                                                           | Code; lifecycle tests.                                                                                 |
| 4   | The font fallback was assumed. Inter was never checked as installed or loaded.                                                                                                                                                                                                        | Code; font-manager tests.                                                                              |
| 5   | A failed node poisoned its subtree. The half-built node stayed attached and untracked, and the stand-in was `visible=false`, so descendants were hidden. A phone-frame failure would have hidden the whole phone.                                                                     | Code; integration test "visible stand-in".                                                             |
| 6   | Terminal messages could be dropped. `send()` only logged when validation failed, for example an over-long substitution string. The layers stayed on the canvas and the UI never finished.                                                                                             | Code; message tests.                                                                                   |
| 7   | Script-built content imports blank by design. `script`, `template` and `noscript` content is removed and nothing detected an empty mount.                                                                                                                                             | Code; sanitizer tests.                                                                                 |

## Not confirmed

- **Why the UI saw no progress from main while layers existed.** Candidates are main-thread starvation by Figma's text layout, a blocked UI thread, or a dropped message. The diagnostics now record the last progress and timings, but only a real Figma run can tell these apart.
- **Whether the blank phone was caused by script-built content, a stand-in subtree, or both.** Both are real defects and both are fixed or reported now. Which one hit the original page is unknown.
- **The 900 px root height.** `fullPage` is implemented, so this is probably a `100vh` shell. Unverified.

## Decisions

- Page scripts stay off. The importer detects pages that look script-dependent (scripts present and empty mount points or templates) and ends in "Added, but it may be incomplete". It never reports a clean success.
- Timeouts bound **our wait only**. Figma's async calls cannot be cancelled. A late result is discarded through the job state and rollback.
- One conversion pipeline remains in `packages/snowy-engine`. The extension is unchanged.

## What changed

Main thread

- `main/import-job.ts`: job state machine (receiving, running, completed, failed, cancelled) with exactly one terminal message per job. An inactivity watchdog resets on real progress (default 60 s). Cancel is synchronous: rollback, terminal message, then the importer is abandoned. `dispose()` rolls back a running job. An immediate `preparing` progress is sent on commit.
- `main/index.ts`: terminal messages fall back to a lean summary, then to a minimal `import.failed`. The build id is sent in `main.ready`.
- `shared/async.ts`: `settleWithin` (never rejects or hangs), `createGate`, `pool`.
- `importer/font-manager.ts`: bounded font list (15 s) and loads (12 s), one retry on timeout only, circuit breaker after 3 timeouts, in-flight dedupe, concurrency 4, fallback candidates limited to installed families (Inter, Roboto, Noto Sans, Arial, Helvetica, Liberation Sans, DejaVu Sans, Open Sans, plus up to 4 more).
- `importer/native-importer.ts`: each node is built then attached. A failure removes the half-built node and adds a **visible** empty stand-in ("X (not imported)") that keeps size, layout and position. Property writes are individually guarded and the failed property names are recorded. Vector writes are bounded. The summary carries a `stats` block (fonts, stand-ins, layer failures, property failures, stage timings).
- `importer/rollback.ts` tracks every created node. `importer/style-writer.ts` checks cancel inside its loops. `importer/cancel.ts` holds `ImportCancelled`.

UI

- `ui/progress.ts`: typed steps with one overall scale (0 to 99, capped until completion) and rank-based rejection of stale messages. `ui/controller.ts`: monotonic overall progress, a 4 s Cancel escape, a stale-bundle check (build id exchanged in the handshake).
- `Processing.tsx`: filename, bar, one activity line with real counts ("6 of 8 fonts ready · 12 s"), a note after 10 s without a report from Figma, step list behind "Technical details". `Done.tsx`: the incomplete variant. `Failed.tsx`: "Stopped during: <step>". Both have **Copy diagnostics**.
- Diagnostics (`ui/diagnostics.ts`) hold counts and timings only. No page content, no telemetry. Copy is local.

Renderer and engine

- `renderer/sanitizer.ts`: script signals and script-dependence detection. `renderer/pipeline.ts` passes them on.
- `packages/snowy-engine/src/index.ts`: counts and reports elements skipped for `opacity: 0` or `visibility: hidden`. `native.ts`: coordinates clamp to ±1,000,000, and NaN or Infinity become 0, so an extreme value no longer fails the whole import.

## Tests

| Command                                                                          | Result on this machine                                                                                                                                                                                                 |
| -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm check` (prettier, eslint, typecheck including the extension, vitest, knip) | pass; 191 vitest tests                                                                                                                                                                                                 |
| `pnpm test:figma`                                                                | pass                                                                                                                                                                                                                   |
| Figma Playwright e2e                                                             | 13/13 existing plus 3 new reliability tests pass                                                                                                                                                                       |
| Figma Playwright offline                                                         | 3/3 pass                                                                                                                                                                                                               |
| Figma Playwright visual                                                          | 17/17 pass; scene similarity 0.9776 to 0.9993                                                                                                                                                                          |
| `pnpm build:figma`, `pnpm zip:figma`                                             | pass                                                                                                                                                                                                                   |
| Extension `pnpm build:extension`, `pnpm test:e2e` (4), `pnpm test:offline` (1)   | pass with `SNOWY_BROWSER=/usr/bin/google-chrome SNOWY_CDP_INSTALL=1`. Without `SNOWY_CDP_INSTALL=1` branded Chrome 158 ignores `--load-extension` and setup times out. That is an environment limit, not a regression. |

New tests: `integration/import-reliability.test.ts` (16: hung, late and rejected fonts, hung font list, stall watchdog, cancel mid-fonts, late result after cancel, cancel then immediate new import, duplicate terminals, hung vector, visible stand-in, failed root removal, oversized substitution), 10 more in `font-manager.test.ts`, `messages.test.ts` (+5), sanitizer and UI tests, `tests/unit/native-clamp.test.ts` (3), `browser/reliability.spec.ts` (3: hung Noto Sans still finishes, Cancel while every font hangs, script-built phone reported incomplete). The mock gained `hangFonts`, `lateFonts`, `listFonts`, `throwOnCreate` and `hangVectors`.

All of these ran against the mock, not Figma. The mock reproduces the failure mode the typings allow (a promise that never settles). It does not show that real Figma does this.

## Known limitations and not done

- Scripts are not run. Script-built layouts import blank and are flagged, not fixed.
- Figit keeps only the first CSS font family, and only the exact string `hidden` clips overflow (`figma.mjs:4310`). Neither is fixed. In-flow rotation inside auto layout is still lost in `place()`.
- Performance work was not done: O(N²) child arrays in `style-writer.ts`, the engine trace loop, and `Array.from(Uint8Array)` for images. No profile was taken.
- Deferred: archive depth cap, mixed-font text runs (scene schema v2).
- A timeout stops our wait only. A hung `loadFontAsync` keeps running inside Figma.

## Real-Figma verification (PENDING)

1. `pnpm build:figma`, then import `apps/figma-plugin/dist/manifest.json` in Figma Desktop (Plugins, Development).
2. Import the original PeptoMemo `index.html`. Expect either a finished import (with the incomplete banner if the phone is script-built) or a failure with a named step within about 60 s of silence. No endless "Loading Figma fonts".
3. Press **Copy diagnostics** and keep the output. It shows the step, counts and timings, which will settle the open questions above.
4. Cancel during fonts and during layers. Expect the canvas to be clean and a new import to start at once.
5. If the original page is shared, add a sanitized copy as a fixture and a regression test.
