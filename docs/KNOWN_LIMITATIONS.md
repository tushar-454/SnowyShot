# Known limitations

- Figma’s clipboard format is unofficial. Browser clipboard contents and native node structures are tested independently from paste into Figma Design.
- Editable typography can differ in Figma. Complex shaping, ligatures, font variation, whitespace, rich spans, and destination fonts require more fidelity testing.
- Cross-origin and sandboxed frames and plugins become labelled placeholders because their pixels are not readable. Cross-origin images and fonts that the page cannot read are placeholders or fall back to other fonts. Closed shadow content is captured in the extension only. Screenshots include rendered pixels.
- Elements with rotation, skew, flips, 3D transforms, masks, clip paths, most filters, vertical text, conic or layered backgrounds and exotic borders are drawn as images, not editable layers. Text inside them uses fonts available to an SVG image, which excludes page web fonts.
- Pseudo-element boxes keep only a solid fill and border when they contain text. Gradients, shadows and transforms on such boxes, and `::first-letter` or `::first-line` styling, are not reproduced.
- Coverage is measured as layer presence and 2 px layout boxes. It does not prove Figma paints the result like the browser. No Figma paste test ran in the repository, so per-side strokes, truncation, blend modes and raster fills are checked from decoded nodes only.
- Brave viewport screenshots can repeat a strip at the bottom in the test environment. Its pixel comparison has passed individual runs and remains unstable.
- Chromium’s screenshot scroll fallback can repeat sticky or fixed content. Very long captures can be downscaled. The screenshot clipboard needs a secure context.
- Firefox can require **Choose page folder** for linked local stylesheets, images, and fonts. The Firefox release ZIP loads temporarily and must be loaded again after restart.
- Version 1 archives store a normalized layer graph and scene metadata and Kiwi design data with embedded images. They contain no thumbnail, source HTML, or font binaries.
- Media supports direct files, data URLs and accessible blobs. DRM and segmented playlist reconstruction are outside the implementation.
- Figit’s node generation and serialization use the capture tab’s main thread and do not yield, at roughly one millisecond per element. The engine analysis yields periodically. A page near the 60,000-element limit can block its tab for about a minute. Size and depth are bounded and exceeding a limit stops the capture with a message.
- Capture temporarily sets `loading="eager"` on lazy images so they load. The change is undone when capture ends or fails.
