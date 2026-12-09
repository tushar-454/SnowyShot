# Browser extension interaction audit

The audit covers the packaged Chromium extension after the floating-toolbar redesign. The Playwright cases exercise the primary capture, selection, export, inspection and cleanup paths in installed Chrome.

## Activation and lifecycle

There is no popup. Clicking the extension icon runs `chrome.action.onClicked`, which grants `activeTab`, injects the toolbar into that tab and shows it at once. Each tab has its own independent instance and state.

- **One instance.** The injected script keeps a singleton (`globalThis.snowyShot`). Another icon click, the keyboard shortcut or a re-injection reuses the live toolbar and keeps its open menus, active tool and position.
- **Shortcut.** The background first checks whether a toolbar is already running in the tab. Alt+Shift+S opens a page that has none and closes one that is open, so the press that creates the toolbar never closes it again.
- **Close extension** (More tools → last row) is a real teardown, not a CSS hide. It ends the active tool, cancels selections and running captures, restores responsive emulation, removes outlines, guides, tooltips, previews and popovers, and plays a 200 ms exit animation (instant under `prefers-reduced-motion`) before unmounting the React root, which runs every effect cleanup, and removing the Shadow DOM host. Saved preferences and tool visibility are untouched, and the next icon click mounts a clean toolbar. Clicking the icon during the exit animation cancels the close.
- **Restricted pages** (`chrome://`, the Web Store, denied file access) cannot be injected into. The click does not throw: the icon shows a `!` badge and a tooltip that says why, and clears on the next successful activation or navigation.
- **Navigation.** A reload or navigation to another document discards the toolbar with the page. Same-document navigation (`pushState`, back and forward) releases active tools so stale selections do not outlive their page; `replaceState` is ignored.

## Floating toolbar

The vertical right rail is replaced by a floating bar at the bottom centre of the page. It holds a SnowyShot logo tile (a link to the author's GitHub profile, also the drag handle), seven tools, a divider and a **More tools** button: Custom (C), Full page (F), Responsive (R), Font inspect (T), Asset grabber (A), Measure (M) and Screenshot (S). Tooltips show the name and shortcut letter. The bar slides up with a CSS-only aurora glow, which is skipped under `prefers-reduced-motion`.

- **Logo.** The tile is a real link to `https://github.com/tushar-454` (new tab, `rel="noopener noreferrer"`) with the tooltip and accessible name "Visit GitHub". Enter follows it. Dragging moves the bar and does not follow the link, and following it never triggers capture or another tool, even with a capture tool armed.
- **Tool visibility animates.** Each tool lives in a persistent slot. Hiding collapses the slot width while the icon fades and scales out. Showing reverses it. The bar stays centred, neighbours slide, and an open More tools menu tracks the bar on every frame. Duration is 220 ms with a non-overshooting curve, using width, opacity and transform only. Hidden slots are `inert` and out of the tab order and accessibility tree. Toggles are optimistic and serialized, so rapid clicking never loses a choice, and the result persists in `hidden`.

- The bar is dark for the `system` and `dark` themes and light only when the theme is `light`.
- Drag the logo tile, or focus it and use the arrow keys, to move the bar. The offset is stored locally and clamped to the viewport. At 390 px wide the bar scrolls horizontally rather than leaving the viewport, and it keeps working at browser zoom.
- Arrow keys, Home and End move focus along the bar (roving tabindex). Every control has an accessible name. Escape cancels the current mode, then closes open menus. With nothing left to cancel, Escape closes the extension from anywhere on the page, except while typing in a page field (the page still receives that Escape). **Close extension** and the Alt+Shift+S shortcut close it too.
- **More tools** holds green switches for Responsive, Asset Grabber, Font Inspect, Measure and Screenshot, saved in `hidden`. Below a separator are Inspect CSS, Typography, Color picker, Contrast, Media, Design tokens, Screenshot options, Last capture details, Settings and Close extension. Right-click (or Shift+click) on Screenshot also opens Screenshot options.
- The old Figma actions menu, the primary-action setting and the rail panels are gone. `figmaMode` remains in the settings schema only so older backups import.

## Interaction counts

Counts start with the toolbar visible and the default settings. Opening the browser action is one separate click. A webpage click or drag counts as one interaction. Hovering costs no click. A browser permission prompt, optional configuration, or the destination paste is outside the counts.

| Workflow                                                   | Steps                                                                                                                       |                  Clicks |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ----------------------: |
| Full page to Figma                                         | Click **Full page**. Capture and copy start at once; the bar shows progress and then **Copied to Clipboard** for about 2 s. |                       1 |
| One element to Figma                                       | Click **Custom** (pill reads **Click to Capture**), click the element. Capture and copy are automatic.                      |                       2 |
| Several elements                                           | **Custom**, Shift+click each element (up to 32), then **Capture (n)**.                                                      |                   N + 2 |
| Responsive capture                                         | **Responsive**, optionally pick a device, then **Capture whole frame** or the element picker in the frame.                  |    2 (3 for an element) |
| Font inspect                                               | **Font inspect**, hover for the tooltip (`Family Weight · size`), click to copy the CSS.                                    |                       2 |
| Asset grabber                                              | **Asset grabber**, then per-thumbnail Download, Copy or Open, or tick items and **Download (n)** for a ZIP.                 |    2 single, N + 3 bulk |
| Measure                                                    | **Measure**, click a reference, hover another element.                                                                      |                       2 |
| Screenshot                                                 | **Screenshot** opens a SnowyShot Screenshot tab with **Copy to Figma**, **Download PNG** and **Download PDF**.              | 1 to open, 1 per output |
| Screenshot variants                                        | Right-click **Screenshot** (or More tools → Screenshot options) for viewport, full page, area and element.                  |                  2 to 4 |
| Inspect, Typography, Color, Contrast, Media, Design tokens | More tools → the item. Inspect and Typography then work on hover; click pins an element.                                    |                       2 |
| Capture details and Save                                   | More tools → Last capture details → Save.                                                                                   |                       3 |
| Hide a tool                                                | More tools → its switch.                                                                                                    |                       2 |
| Close the extension                                        | More tools → Close extension (or the shortcut). The next icon click mounts a clean toolbar.                                 |                       2 |

Capture failures stay visible in the bar with a single **Retry**. Cancel is always one click or Escape and leaves the page as it was.

## Responsive frame

Responsive mode dims the page and shows a device frame (Mobile 375 × 812, Tablet 768 × 1024, Desktop 1440 × 900, Custom, or Split) centred on the screen, with Rotate, an element picker and **Capture whole frame**. The frame is a sandboxed, script-free `srcdoc` snapshot of the current DOM and its computed style sheets, scaled to fit. SnowyShot captures from that copy, so the page is never emulated or resized and no debugger is attached. Because it is a snapshot, scripts do not run in it and cross-origin iframes show a placeholder. The snapshot omits data larger than 24 MB. Closing the frame always removes it.

## Screenshot tab

The Screenshot tool renders a PNG in the page, validates it in the background worker (PNG signature and size), keeps it in the local library database and opens `screenshot.html?id=...`. The record is deleted when that tab closes, and only the newest four are kept. The tab offers **Copy to Figma**, **Download PNG** and **Download PDF**. The PDF is written by `lib/pdf.ts` (one page, JPEG stream, no library). If the tab cannot open, a preview with Save and Copy appears in the page. The after-capture setting can send the image straight to a download or the clipboard instead.

## Shortcuts and stored preferences

The browser toolbar shortcut is Alt+Shift+S by default. Chromium can show or change the binding at `chrome://extensions/shortcuts` or `brave://extensions/shortcuts`. Assignable commands cover full-page Figma capture, element capture, viewport screenshot, inspection, measurement and element color sampling. The existing configurable Alt+Shift+letter shortcut captures one element when the toolbar is open and ignores editable targets. Browser-level shortcuts follow Chromium’s dispatch rules.

Screenshot preview (the new tab) is the default. Download and image copy are opt-in. The selected color format and custom responsive dimensions persist locally. Existing settings files gain defaults for new fields. Current selections, hover state and screenshots are kept in memory and cleared on toolbar close. The local capture library remains opt-in.

## Verification boundaries

The browser tests use real extension installation, file-access settings, a local HTTP fixture, capture downloads, clipboard HTML and document interactions. The clipboard retry test temporarily denies writes in the extension’s test context and verifies a real retry. The viewport test compares the PNG downloaded from the screenshot tab against the page with the password field masked. Screenshot downloads report that they started because an anchor download does not provide completion status.

Figma Design paste, actual native EyeDropper screen sampling, browser permission UI appearance, and OS-specific shortcut conflicts require manual checks. Tests exercise computed color sampling and actual clipboard output. Contrast analysis covers simple computed color pairs, and does not inspect final composited pixels. Browser-action activation is exercised with the real action click (`Extensions.triggerAction`), which Chrome occasionally drops right after a tab is created, so the fixture re-sends it until it takes effect. No before-and-after performance measurement was taken.

## Changed files

- `apps/extension/components/` contains the toolbar, mount lifecycle, inspector, color, assets and responsive changes in `Toolbar.tsx`, `toolbar/` (bar, pill, popovers, more menu, asset grabber, responsive frame, overlays, `toolbar.css`), `mount-toolbar.tsx`, `Inspector.tsx`, `ColorPanel.tsx` and `AssetsPanel.tsx`.
- `apps/extension/entrypoints/` contains `background.ts` (action click and shortcuts) and `options/main.tsx`. The updated manifest commands are in `apps/extension/wxt.config.ts`. `entrypoints/screenshot/` is the preview tab. Shared panel styles are in `apps/extension/ui.css`.
- `apps/extension/lib/` contains `actions.ts`, `asset-actions.ts`, `assets.ts`, `color.ts`, `db.ts`, `inspect.ts`, `messages.ts`, `pdf.ts`, `settings.ts` and `snapshot.ts` for clipboard validation, asset export, color output, contrast, IPC, the screenshot hand-off, the PDF encoder and preferences.
- `tests/browser/` contains the updated `extension.spec.ts`, `offline.spec.ts`, `visual.spec.ts`, `benchmark.spec.ts` and shared `fixtures.ts`. `tests/unit/tools.test.ts` checks the version-one settings migration and the screenshot message schema, and `tests/unit/pdf.test.ts` checks the PDF encoder.
- `README.md`, `docs/IMPLEMENTATION.md` and this audit describe the updated workflows, scope and verification.
