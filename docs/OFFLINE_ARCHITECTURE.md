# Offline architecture

The toolbar, styles, fonts, parser and encoder are bundled. SnowyEngine supplies both Figit resource loaders. Figit’s default CDN font loader and remote image loader are bypassed.

An image’s browser-selected source takes precedence over its fallback URL. Source resolution supports local file assets, same-context blob and data URLs, and allowed same-origin cache hits. Canvas provides a fallback for origin-clean rendered images. Unavailable resources generate warnings. Local font faces are discovered through accessible CSS rules, and fontkit reads supported TTF, OTF, WOFF and WOFF2 data. Bundled Noto Sans and Noto Sans Bengali supply fallback metrics.

Capture, clipboard preparation, screenshots, history, and archive export and import work independently of Figma’s session. Figma itself can require connectivity and destination font access. The separate direct media download tool can contact a media server only after user action.
