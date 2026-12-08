# Known limitations

- Figma’s clipboard format is unofficial. Chromium clipboard contents and native node structures are tested independently from paste into Figma Design.
- Editable typography can differ in Figma. Complex shaping, ligatures, font variation, whitespace, rich spans, and destination fonts require more fidelity testing.
- Lazy resources, cross-origin images and fonts, closed shadow content, inaccessible frames, and CSS-generated text can be omitted. Screenshots can include their rendered pixels.
- Brave viewport screenshots can repeat a strip at the bottom in the test environment. Its pixel comparison has passed individual runs and remains unstable.
- The screenshot pipeline prefers DevTools. Scroll fallback can repeat sticky or fixed content. Very long captures can be downscaled. The screenshot clipboard needs a secure context.
- Version 1 archives store a normalized layer graph and scene metadata and Kiwi design data with embedded images. They contain no thumbnail, source HTML, or font binaries.
- Media supports direct files, data URLs and accessible blobs. DRM and segmented playlist reconstruction are outside the implementation.
- Figit’s node generation and serialization use the capture tab’s main thread. Analysis yields periodically. Capture size and depth are bounded.
