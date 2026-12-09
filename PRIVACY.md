# Privacy

SnowyShot has no account system, telemetry, tracking, or hosted processing. User actions start analysis of the current tab or permitted local file. Capture uses rendered content and accessible local or cached assets. Asset tools display source URLs and can copy them on request.

Capture history is disabled by default. When enabled, the extension stores titles, capture times, design and font metadata, warnings, and native design bytes in extension-owned IndexedDB. Payloads are deduplicated by a SHA-256 hash. Chrome Storage keeps settings and short-lived device emulation and download state. Retention runs when a capture is added.

Editable capture copies what the page shows in form controls: the value of text, search, email, URL, number and date fields and text areas, the placeholder when a field is empty, the selected option of a menu, button labels, and the checked state of checkboxes, radios, ranges and similar controls. These become editable text or an image of the control in the clipboard and in exported files. The browser's own autofill UI is never captured.

Some fields are never copied in clear text. Password fields, hidden inputs, fields whose `autocomplete` includes a payment value (`cc-number`, `cc-csc`, `cc-exp` and the other `cc-*` tokens) or `one-time-code`, `new-password` or `current-password`, and fields styled with `-webkit-text-security` are replaced by a fixed run of bullets that does not reveal their length. Hidden inputs are left out. Page content that is not a form field, such as a card number printed in a paragraph, a `contenteditable` region or personal data in an iframe or image, is copied like any other content. The Figma plugin imports trusted local files and masks only password fields.

Screenshot capture hides discovered form controls in accessible documents and open shadow roots. Controls in inaccessible frames, custom controls, and personal data displayed as ordinary page content can still appear. Clipboard and exported files can contain sensitive page content.

Capture reads lazy images and image data that the page already loaded. To load a lazy image it briefly sets `loading="eager"` on it and restores it afterwards. Embedded frames from another origin are not read; they appear as labelled placeholders. Hidden content with `opacity: 0` is kept in the capture as a hidden layer.

Direct media download is a separate explicit action. Chromium may contact the original media server using its existing browsing session.

Delete individual records or choose **Clear history** in **Settings → Capture library**. Removing SnowyShot clears extension-owned browser storage. Saved files and clipboard contents are managed by the user’s system.

## Figma plugin

The Figma plugin declares no network access, so it cannot send your files anywhere. The HTML, ZIP or archive you choose is read in the plugin window, converted locally, and drawn into your open Figma file. It has no account, telemetry or hosted conversion. Page scripts are removed rather than run, and resources outside the files you provide are not fetched. Plugin preferences (viewport, toggles, font mappings) are stored with Figma's per-plugin client storage on your machine. Imported layers become part of your Figma file and follow its sharing settings.
