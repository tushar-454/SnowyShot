# Security

SnowyShot validates internal messages, sender context, URLs, file types and resource budgets. HTTP(S) injection uses activeTab. Local file access requires enabling the browser’s file URL setting. File reads are constrained to recognized resources in the local page’s directory or subdirectories. The extension has no general network proxy.

Conversion runs in Chromium’s isolated world and the UI uses a Shadow DOM. SVG downloads exclude executable markup, event handlers, unsupported elements and external references. Captures omit standard sensitive inputs. Screenshots mask discovered form controls in accessible documents and open shadow roots during acquisition.

Archives use a fixed versioned ZIP layout, bounded stored entries, SHA-256 integrity checks, Zod metadata validation, an expected Kiwi schema, and bounded Kiwi inflation. Checksums detect corruption. Use archives from sources you trust.

Report suspected security issues through the repository’s private vulnerability-reporting channel when available. Include the browser and extension version and a sanitized fixture. Keep credentials and personal data out of public reports.

## Figma plugin

Uploaded HTML is untrusted. It is sanitized with DOMPurify and a CSS processor, stripped of scripts, handlers, forms and external references, and rendered only in an offscreen iframe with an opaque origin (`sandbox="allow-scripts"`, no same-origin) and a CSP that allows no network and only a nonce-matched SnowyShot script. The frame talks to the plugin over a private message port, and its output is schema-validated before use. UI-to-main messages are typed, job-scoped and size-bounded, and the main thread contains no DOM or network code. ZIP and archive inputs are checked for path traversal, truncation and expansion. The manifest allows no network domains. The plugin has been tested against hostile fixtures in a mock Figma environment, not in Figma itself; see [testing](docs/FIGMA_PLUGIN_TESTING.md).
