# Privacy

SnowyShot has no account system, telemetry, tracking, or hosted processing. User actions start analysis of the current tab or permitted local file. Capture uses rendered content and accessible local or cached assets. Asset tools display source URLs and can copy them on request.

Capture history is disabled by default. When enabled, the extension stores titles, capture times, design and font metadata, warnings, and native design bytes in extension-owned IndexedDB. Payloads are deduplicated by a SHA-256 hash. Chrome Storage keeps settings and short-lived device emulation and download state. Retention runs when a capture is added.

Editable capture omits standard form controls and contenteditable subtrees. Screenshot capture hides discovered form controls in accessible documents and open shadow roots. Controls in inaccessible frames, custom controls, and personal data displayed as ordinary page content can still appear. Clipboard and exported files can contain sensitive page content.

Direct media download is a separate explicit action. Chromium may contact the original media server using its existing browsing session.

Delete individual records or choose **Clear history** in **Settings → Capture library**. Removing SnowyShot clears extension-owned browser storage. Saved files and clipboard contents are managed by the user’s system.

## Figma plugin

The Figma plugin declares no network access, so it cannot send your files anywhere. The HTML, ZIP or archive you choose is read in the plugin window, converted locally, and drawn into your open Figma file. It has no account, telemetry or hosted conversion. Page scripts are removed rather than run, and resources outside the files you provide are not fetched. Plugin preferences (viewport, toggles, font mappings) are stored with Figma's per-plugin client storage on your machine. Imported layers become part of your Figma file and follow its sharing settings.
