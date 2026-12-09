# Floating toolbar and engine fidelity plan

Date: 2026-12-09. Approved by the user without further questions ("proceed with the full implementation").

## Intent

1. Replace the vertical rail with a bottom-centre floating toolbar whose layout and interactions match the reference video `figshot-overview.mp4` (repo root, untracked). SnowyShot keeps its own name, logo and colours for branding.
2. Audit the whole capture and conversion pipeline (`packages/snowy-engine`) so that every visible node of a selection reaches Figma, with a visible fallback or a warning instead of a silent drop.
3. Prove it with a stress page, a DOM-to-Figma-node coverage audit, automated regression tests and measured performance.

Non-goals: accounts, telemetry, hosted conversion, remote code, a second conversion pipeline, new runtime dependencies without a licence check.
Anti-goals: a UI that looks right but breaks the existing tools; a "fix" that makes capture pass tests by hiding warnings.

## Approaches considered

- **A. Patch the rail and add a bottom bar.** Rejected: two UIs, and the rail's panel layout is what makes workflows long.
- **B. Rebuild the toolbar shell as a bottom pill with per-tool popovers and mode pills; reuse the existing tool logic (Inspector, AssetsPanel, ColorPanel, Responsive, lib/\*).** Chosen.
- **C. Rewrite everything from scratch.** Rejected: loses tested behaviour (cancellation, cleanup, clipboard retry).

Engine: extend Figit through SnowyEngine (single pipeline, per AGENTS.md); measure with a DOM-to-node coverage audit first, then fix by category. A raster fallback is used where native conversion is not possible.

## Workstreams (run in isolated git worktrees, merged by the lead)

| Stream                 | Owns                                                                                                                                                                                       |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| UI (`feat/figshot-ui`) | `apps/extension/**`, `tests/browser/{extension,visual,fixtures}.spec/ts`, selector updates in `tests/browser/offline.spec.ts`, `tests/unit/tools.test.ts`, `docs/BROWSER_EXTENSION_UX.md`  |
| Engine (`feat/engine`) | `packages/snowy-engine/**`, `tests/fixtures/stress/**`, new `tests/browser/fidelity.spec.ts`, new `tests/unit/engine-*.test.ts`, `docs/CONVERSION_SUPPORT.md`, `docs/KNOWN_LIMITATIONS.md` |
| Lead                   | merge, `docs/IMPLEMENTATION.md`, README, full verification, final video-vs-build parity review                                                                                             |

## Reference UI spec (measured from the video, 1920x1080 recording)

Toolbar (idle): fixed, bottom centre of the viewport, about 12 to 16 px above the bottom edge. Two dark rounded blocks side by side with about 6 px gap:

- Logo tile: about 45x45, radius about 12, dark (#27272a-ish), brand mark centred (lavender tint).
- Tool bar: about 333 px wide, 45 px high, radius about 14, near-black (#232326-ish) with a soft large shadow. Seven icons on a 40 px pitch, icons about 20 px, light grey outline style (stroke ~1.5): Custom (cursor with sparkle rays), Full page (scan/frame corners around a square), Responsive (monitor + phone), Font inspect (an italic f with magnifier), Asset grabber (image in rounded square), Measure (ruler with vertical arrows), Screenshot (camera). A 1 px vertical divider, then a "more tools" grid icon (four small shapes, one is an x).
- Entrance: slides up with an animated rainbow aurora glow (magenta, orange, yellow, violet) behind the bar for about 1 s, then fades.
- Tooltip: small mid-grey pill above the hovered icon, 12 px text, muted shortcut letter after the label ("Custom C").
- Hover: icon turns white, subtle rounded background.

Custom (element pick) mode: bar content changes to logo tile plus a pill group: a blue-tinted chip "Click to Capture" (indigo text, small sparkle-cursor icon) and a lighter-dark "Cancel" button. Hovering a page element draws a 1 px dashed purple (#8b5cf6-ish) outline with a light purple tint and a purple badge below-left with the size ("375 x 33"). Click captures and copies in one step; the chip changes to a green check chip "Copied to Clipboard" next to Cancel; it reverts to the idle bar after about 2 s or on Cancel. Esc cancels. Full page does the same in one click (no selection).

Responsive: dims the page to a dark (#18181b) backdrop and shows the page in a centred rounded device frame (2 px light border, radius about 16) at the preset size. Bar becomes: logo | device selector ("Mobile 375x812" with chevron) | Rotate | two mode icons (pick element, full frame) | Cancel. The selector opens an upward list: Split, Mobile (375x812), Tablet (768x1024), Desktop (1440x900), Custom. "Click to Capture" chip appears for capture within the frame.

Font inspect: hovering text shows a dark pill tooltip above the pointer: "Fira Mono Light · 26.24px" (family and weight, size). Click copies or pins.

Asset grabber: a dark card popover (about 325 px wide, radius about 12) above the bar, page dimmed lightly. Title "Asset Grabber" (bold 12), subtitle "Export Images, Icons & Video" (10, muted). Tabs as small pills with counts: "SVG (n) IMG (n) Video (n) All (n)", active tab lighter. Close X at top right. A grid of about 75 px thumbnails, each with a checkbox top-left and on hover three icon buttons (download, copy, open). Footer: "Select All" checkbox on the left, "Download (n)" button on the right (disabled at 0).

Measure: hovering an element draws a dashed purple outline, a size badge ("213 x 315") below it, thin full-width guide lines, and edge badges ("51px") between the outline and the page edge or reference. Distances to a reference element show in teal badges ("20px").

Screenshot: opens an extension page (new tab) with a dark background, header "SnowyShot Screenshot 1920 x 999 px" on the left, buttons on the right: a filled blue "Copy to Figma", then "Download PNG" and "Download PDF" (dark grey). The image fills the page centred on a dark canvas. After copying, the first button reads "Copied to Figma" (disabled-looking) and a small green toast appears bottom centre: "Screenshot copied. Paste into Figma."

More tools menu (grid icon): a small dark card above the bar with rows (icon, label, green toggle): Responsive, Asset Grabber, Font Inspect, Measure, Screenshot. The toggles show or hide those tools in the bar.

## Reference frames

Contact sheets and crops were extracted to `/tmp/claude-1000/s/248526509754/scratchpad/frames/` (sheet01..07.jpg are 2x2 sheets at 4 s intervals, tb_idle.png, tb_pill.png, tb_resp.png, assets.png, settings.png are zoomed crops). Regenerate any time with ffmpeg from `figshot-overview.mp4`.

## Phases

### UI stream

1. Toolbar shell: new bottom-centre bar, logo tile, 7 tool icons, divider, more-tools menu, tooltips, entrance animation, `prefers-reduced-motion` support, dark/light themes kept, keyboard access (roving tab, Esc, aria labels).
2. Mode pill: Custom pick and Full page one-click capture-and-copy, hover outline and size badge, copied state, cancel and error recovery (clipboard retry preserved).
3. Responsive device frame mode, Font inspect hover tooltip, Asset grabber popover, Measure overlay, Screenshot preview extension page with Copy to Figma, Download PNG, Download PDF (minimal self-written PDF encoder, no new dependency).
4. Extra tools (Inspect CSS, Color, Contrast, Media, Typography details, design tokens, multi-select capture, settings) preserved in the more-tools menu, off the bar by default, with popovers reusing the existing panel components.
5. Popup, options, background and settings migration (hidden-tools list stays backward compatible), shortcuts preserved.
6. Update browser tests, screenshots, `docs/BROWSER_EXTENSION_UX.md`.

### Engine stream

1. Baseline audit: stress page plus coverage auditor mapping each visible DOM node (box, text, paint) to a produced node via the converter trace. Produce a first failure table.
2. Fix by category, with a fallback or warning for anything not native: nested children and display:contents, text and fonts and line heights, images (lazy, srcset, picture, background, object-fit/position), SVG and icons (use, sprites, masks), backgrounds, gradients, borders, shadows, opacity, flex and grid and positioning, form controls (values, placeholders, select, checkbox, radio, range, buttons, masked passwords), pseudo-elements (content text, counters, ::marker, ::placeholder where possible), transforms, clip and overflow, open shadow DOM and same-origin iframes, cross-origin iframes and closed shadow as labelled placeholders, sticky and fixed, scroll containers, large pages.
3. Performance: measure with the benchmark fixtures before and after, cut redundant `getComputedStyle` and layout reads, bound memory, keep cancellation.
4. Tests: vitest and Playwright regression for each category plus the stress page coverage threshold.

### Lead

Merge streams, rebuild, run `pnpm check`, build, e2e, offline, visual, figma-plugin tests; re-extract frames from the video and compare to a screenshot of the built toolbar; update `docs/IMPLEMENTATION.md` and README; final report with manual Figma checks.

## Verification limits

Actual paste into Figma Design cannot be run here. Native node data is verified by decoding the Kiwi payload and by the coverage audit. Anything depending on Figma rendering is listed as manual.
