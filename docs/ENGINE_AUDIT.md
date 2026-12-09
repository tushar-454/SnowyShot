# Engine conversion audit

Scope: `packages/snowy-engine` on top of Figit `@figit/dom-to-figma` 0.2.4 and `@figit/fig-kiwi` 0.2.0. Figit in `node_modules` is untouched. Every change is in SnowyEngine, as analysis before conversion or as post-processing after it. There is still one production pipeline: `analyze()` → Figit `convert()` → post-processing → `validateLayers` → Kiwi encode.

## How coverage is measured

`packages/snowy-engine/src/audit.ts` walks the same DOM scopes the converter does (capture roots, open and closed shadow roots, same-origin frames) and maps every visibly rendered item to what the converter produced. The mapping uses the Figit trace (`guid`, `domPath`, `rect`), resolved through child indexes rather than `querySelector`. An item is one of:

| Category      | Meaning                                                                                   |
| ------------- | ----------------------------------------------------------------------------------------- |
| `native`      | The element has its own editable frame, rectangle or vector layer.                        |
| `text`        | The element, or its text node, became a TEXT layer.                                       |
| `vector`      | Inline SVG geometry became vector layers.                                                 |
| `image`       | An `img`, canvas or video frame became an image fill.                                     |
| `raster`      | A local raster fallback (SVG `foreignObject`, canvas or in-memory image) draws it.        |
| `synthetic`   | Text or boxes the DOM does not hold as text: form values, pseudo-elements, list markers.  |
| `placeholder` | A labelled frame of the measured size, plus a warning (cross-origin frame, missing image) |
| `hidden`      | `opacity: 0` content kept as a `visible: false` layer. Not counted as eligible.           |
| `none`        | Nothing represents it. Reported with selector, tag and reason.                            |

Eligible means visibly rendered: it has a box, a paint or text. `display: none`, `visibility: hidden` and `opacity: 0` items are reported separately (`hiddenLayers`, `hiddenSkipped`). Visually hidden idioms (`clip: rect(0 0 0 0)`, `clip-path: inset(50%)`) are not eligible.

Geometry compares each layer's box with the browser's measured box, relative to its capture-scope root, with a 2 px tolerance. Fixed, off-screen and transformed branches are excluded and counted separately.

The report is returned by `SnowyEngine.convert()` and `capture()` as `audit`. A bounded summary is stored in the optional `Scene.coverage` field (zod-validated; version 1 archives without it still import) and the misses are added to `Scene.warnings`.

Limits of the audit: it proves that something represents each element and that layout boxes match. It does not prove that Figma paints the result like the browser. A raster or a placeholder counts as represented, which is why those categories are reported separately.

## Stress page

`tests/fixtures/stress/` is a deterministic page with no network access. It covers header, flex, grid, positioning, transforms, overflow, backgrounds, borders, effects, pseudo-elements and counters, lists and tables, every form control, typography (Bengali, RTL, emoji, vertical text), images (plain, `object-fit`, `object-position`, `srcset`, `picture`, lazy, `data-src`, broken), inline SVG (`use`, gradients, masks, clip paths), canvas, video, object/embed, open and closed shadow DOM, same-origin, sandboxed, data URL and cross-origin frames, details/dialog/`display: contents`, hidden content, and a scale section of about 1,900 items with 80 levels of nesting.

## Baseline (unmodified engine, audit only)

Measured with `SNOWY_DUMP` on the stress page, Chromium 158: 2,477 eligible items, 2,415 represented, **62 unrepresented (97.50%)**. 7 more were skipped as hidden. Warnings said `skipped` or `omitted` for most of them, but the exact elements were not listed anywhere.

| Count | Group    | Kind         | Reason                                                                                 |
| ----: | -------- | ------------ | -------------------------------------------------------------------------------------- |
|    27 | s-forms  | element      | Form control dropped as a private field (26 controls, 1 text node)                     |
|    14 | s-pseudo | pseudo       | `::before`/`::after` with text, counters, quotes, `attr()` or images not converted     |
|    12 | s-lists  | pseudo       | List markers (`::marker`, ordinals, bullets) not converted (8 lists, 2 pseudo, 2 misc) |
|     4 | s-images | element      | Lazy or `data-src` images and a broken image: no layer produced                        |
|     2 | s-embed  | embedded     | Sandboxed and data-URL frames: content not captured                                    |
|     1 | s-svg    | element      | A circle filled by a gradient defined elsewhere in the SVG: no layer produced          |
|     2 | s-misc   | element/text | Descendant of a `visibility: hidden` parent skipped with its explicit-visible children |

Other defects found by decoding the produced nodes (the audit saw an element and a layer, but the layer was wrong):

| Defect                                                                                                    | Cause in the pipeline                                                |
| --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Text-only elements lost gradients, background images and box shadows                                      | Figit classifies "plain text" without looking at `background-image`  |
| Rotated, skewed and flipped elements flattened to their bounding box                                      | Figit reads `getBoundingClientRect` of the transformed element       |
| Per-side border widths became one uniform stroke at the widest side                                       | Figit writes one `strokeWeight`                                      |
| `outline`, `double`/`groove`/`ridge` borders, `border-image` and gradient borders dropped or misdrawn     | Not modelled                                                         |
| Multi-layer backgrounds painted only the first layer; background position, repeat and size ignored        | Figit uses one fill and a coarse scale mode                          |
| `object-fit: none`/`scale-down` and `object-position` ignored                                             | Figit maps them to FIT/FILL                                          |
| Elements with `mask`, `clip-path`, non-blur `filter` and vertical text drawn without the effect           | No native equivalent                                                 |
| Text inside a raster fallback duplicated by a live text layer                                             | Text nodes of a visited element are always converted                 |
| `overflow: scroll/auto/clip` did not clip                                                                 | Figit only disables masking for `hidden`                             |
| `text-overflow: ellipsis` and `-webkit-line-clamp` showed all text                                        | Text layer sized to the full text                                    |
| `line-height: normal` text used Figit's estimate, not the browser's spacing                               | Estimated 1.2x                                                       |
| Every layer named "Container"                                                                             | Figit has no naming input                                            |
| 64-item embed cap, 300-level depth cap, 12,000-element cap, aborted or silently truncated                 | Hard-coded limits                                                    |
| `chrome.dom.openOrClosedShadowRoot` throws for SVG elements, breaking capture of any page with inline SVG | Found by the existing extension e2e after wiring closed shadow roots |

## What changed

Principle applied everywhere: a native editable layer, otherwise a local raster fallback, otherwise a labelled placeholder of the measured size plus a warning. Nothing is dropped silently.

Pipeline (`analyze.ts`, `index.ts`)

- Form controls are captured in live capture: value, placeholder, selected option text, button labels as editable text; checkbox, radio, range, color, file, progress and meter by a local raster of the native control. Passwords, `type=hidden`, `cc-*`, `one-time-code`, `new-password`, `current-password` and `-webkit-text-security` fields are replaced by a fixed run of bullets and never copied. `includeFields` keeps its meaning (trusted offline imports: only real passwords stay masked).
- Pseudo-elements: `content` text, counters, quotes, `attr()` and list markers become text layers (with a box for badges), positioned by measurement against an off-screen holder. Empty or image-only pseudo-elements that the native path cannot express are rasterized locally.
- Lazy images: `loading="lazy"` is set to `eager` for the capture and always restored; `data-src`, `data-lazy-src` and `currentSrc` are tried; an image that still has no pixels becomes a labelled placeholder.
- `opacity: 0` content is a hidden layer with a warning count. A `visibility: hidden` parent keeps its visible children; the parent's own paint is removed.
- Cross-origin frames, objects and embeds become labelled `iframe (cross-origin)` style placeholders. Closed shadow roots are read through `chrome.dom.openOrClosedShadowRoot`; the engine accepts a `shadowRoot` resolver.
- Raster fallbacks (`raster.ts`): SVG `foreignObject` with inlined computed styles, drawn from a `data:` URL (Chromium taints a canvas after drawing a `blob:` SVG that contains a `foreignObject`). Used for `mask`, `clip-path`, non-blur `filter`, rotation, skew, flip and 3D, vertical text, conic and repeating gradients, multiple background layers, `border-image`, exotic border styles and gradient borders. Complex inline SVG (`use`, filters, masks) is serialized with its referenced definitions copied in.
- Background position, size and repeat, `object-fit: none/scale-down` and `object-position` are drawn into the image instead of approximated.
- Post-processing: per-side border weights (`borderStrokeWeightsIndependent`), outlines as native stroked frames, `blendMode`, `textTruncation`/`maxLines` for ellipsis and line clamp with the layer fitted to its container, browser line spacing for `line-height: normal`, text opacity no longer applied twice, overflow clipping for scroll/auto/clip containers, readable layer names (`aria-label`, `tag#id`, `tag.class`), and fallback text of `textarea`, `canvas` and similar removed.
- Limits: 60,000 elements (was 12,000), 1,500 levels (was 300), no embed cap, an actionable error instead of a silent cut. Archive export drops the optional graph when a very large scene would exceed the 5 MB scene limit.
- Console warnings from Figit (`Failed to process node`) are collected and reported instead of printed.

Tooling

- `Scene.coverage`, `Conversion.audit`, `Capture.audit`, `compareGeometry`, `buildReport`, `summarize`, `coverageWarnings`, `maskText` are exported.
- `tests/browser/harness/` bundles the engine for a page; `tests/browser/engine-harness.ts` serves the stress page and fonts and decodes the Kiwi bytes. No extension UI is involved.

## After (same stress page)

2,478 eligible, 2,478 represented: **0 unrepresented (100%)**.

| Category      | Baseline | After |
| ------------- | -------: | ----: |
| native        |    1,181 | 1,190 |
| text          |    1,207 | 1,186 |
| vector        |       11 |    11 |
| image         |       14 |    13 |
| raster        |        2 |    27 |
| synthetic     |        0 |    44 |
| placeholder   |        0 |     7 |
| hidden layers |        0 |     4 |
| none          |       62 |     0 |

Layers 2,640 → 2,740, embedded assets 10 → 59 (raster fallbacks and the lazy images that now load). Geometry: 1,440 layers compared, 0 beyond 2 px (baseline 1,421 compared, 1 beyond: an element positioned at `left: -9999px`, now excluded as off-screen).

The Playwright floor is 99%. It is set below the measured 100% so a font or platform difference does not fail the suite, and above any real class of dropped content (the smallest baseline class was 1.1%, forms).

## Performance

Fixtures: the extension benchmark (`tests/browser/benchmark.spec.ts`, real extension, full-page capture) and a 10,001-element synthetic page (2,000 flex rows) through the harness. Same machine, Chromium 158. The machine was shared with other work (load average 6 to 9), so absolute times varied by 30% between runs. Rows below are back-to-back pairs.

Extension, `scene.durationMs` (ms):

| Fixture (elements) | Before | After | Notes                                           |
| ------------------ | -----: | ----: | ----------------------------------------------- |
| small (63)         |    611 |   675 | 91 layers vs 83: pseudo text, form values added |
| medium (388)       |  1,061 | 1,181 |                                                 |
| large (1,538)      |  2,988 | 3,157 |                                                 |
| complex (73)       |    413 |   455 |                                                 |

On an idle machine an earlier pair gave large 2,444 → 2,023 and small 365 → 557. Net: within about ±10% of baseline.

Synthetic page, 10,001 elements, 12,004 layers (wall time, ms):

| Variant                    |                                       ms | Breakdown                                                                                  |
| -------------------------- | ---------------------------------------: | ------------------------------------------------------------------------------------------ |
| Baseline engine            | 13,771 (idle), 14,800 to 15,300 (loaded) | analyze 0.5 s, Figit convert 10.5 s, own encode 2.7 s                                      |
| First audit implementation |                                   21,486 | audit alone 6.3 s (`describeElement` per record, quadratic sibling scans)                  |
| Final, audit on            | 11,970 (idle), 16,200 to 16,900 (loaded) | analyze 0.8 s, convert 8.3 to 11.8 s, post-process 0.1 s, audit 0.2 to 0.4 s, encode 2.5 s |
| Final, audit off           |                            11,432 (idle) |                                                                                            |

What the profile shows: 60 to 70% of the time is Figit (`writeFloat`, `encodeMessage`, `elementDomPath`) plus the second Kiwi encode and garbage collection. SnowyEngine's own work is under 1.5 s. Figit encodes inside `convert()` and SnowyEngine must encode again after post-processing, so the encode is paid twice; avoiding that needs a Figit change.

Optimisations applied: audit selectors are computed only for reported items and groups are inherited during the walk (6.3 s → 0.3 s); `domPath` is resolved by child index instead of `querySelector` per entry (this removed the baseline's per-entry selector evaluation); computed styles are read once per element and pseudo-element styles once instead of four times; the per-scope root rect is cached; the analysis yields every 100 elements; `converter.clearCache()`, the holder and every temporary page change are released in `finally`.

Remaining cost: Figit's `convert()` runs on the main thread without yielding, about 0.8 to 1.2 ms per element. A 60,000-element page can block the tab for a minute. The progress UI stays up only through the analysis and encode stages.

## Verification

Run in `/home/tushar/Documents/code/SnowyShot-engine`, Chromium 158 via `SNOWY_BROWSER=/usr/bin/google-chrome SNOWY_CDP_INSTALL=1`.

| Command                                    | Result                  |
| ------------------------------------------ | ----------------------- |
| `pnpm format:check`, `pnpm lint`           | clean                   |
| `pnpm typecheck` (extension, plugin, root) | clean                   |
| `pnpm test`                                | 238 passed (192 before) |
| `pnpm deps:check`                          | clean                   |
| `pnpm test:figma`                          | 182 passed              |
| `pnpm build`                               | extension built         |
| `pnpm test:e2e`                            | 7 of 7 passed           |
| `pnpm test:offline`                        | 3 of 3 passed           |
| `--project fidelity`                       | 15 of 15 passed         |
| `--project benchmark`                      | passed, numbers above   |
| `pnpm test:visual`                         | 2 of 2 passed           |
| `pnpm test:figma:e2e`                      | 17 of 17 passed         |
| `pnpm test:figma:offline`                  | 3 of 3 passed           |
| `pnpm test:figma:visual`                   | 17 of 17 passed         |

The Figma plugin projects run against the repository's Figma mock, not a real Figma. Nothing here pastes into Figma Design, so rendering of the produced nodes, including raster fills, per-side strokes, text truncation and blend modes, is unverified until pasted into the real application.

## Remaining issues

- Real Figma paste is unverified (see above). Node structure is asserted from the decoded Kiwi bytes only.
- Text inside raster fallbacks is drawn with fonts the capture tab can load into an SVG image. Page web fonts are not available inside the SVG image, so such text can use a fallback face. These elements are not editable.
- Rotated, skewed or flipped elements are raster, not editable. Native rotation needs descendants measured without the transform.
- Dashed and dotted borders are Figit's vector segments; 3D transforms and `perspective` are raster.
- Pseudo-element boxes carry only a solid fill and a uniform solid border. Gradients, shadows and transforms on a pseudo-element with text are not reproduced. `::first-letter`, `::first-line` and `::placeholder` styling beyond colour are not modelled. Counter scope follows document order and does not model `counter-reset` on siblings exactly.
- Cross-origin and sandboxed frames and `object`/`embed` plugins are placeholders: their pixels are not available without a screenshot. Video is its poster frame, or a placeholder when none exists.
- Closed shadow roots are only readable in the extension (`chrome.dom`). The harness simulates them by recording `attachShadow`.
- Sticky and fixed elements keep their measured position at capture time. They were audited for presence, not for scroll behaviour.
- `line-height: normal` and truncation use the browser's line count. Figma text metrics for substituted fonts can still wrap differently.
- Figit's `convert()` does not yield (see Performance). The 60,000-element cap bounds the worst case.
- Whether Figma accepts every Kiwi field written by the post-processing (`borderStrokeWeightsIndependent`, `textTruncation`, `maxLines`, `blendMode`) is unverified. The schema in `@figit/fig-kiwi` defines them.
