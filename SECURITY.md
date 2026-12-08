# Security

SnowyShot validates internal messages, sender context, URLs, file types and resource budgets. HTTP(S) injection uses activeTab. Local file access requires enabling the browser’s file URL setting. File reads are constrained to recognized resources in the local page’s directory or subdirectories. The extension has no general network proxy.

Conversion runs in Chromium’s isolated world and the UI uses a Shadow DOM. SVG downloads exclude executable markup, event handlers, unsupported elements and external references. Captures omit standard sensitive inputs. Screenshots mask discovered form controls in accessible documents and open shadow roots during acquisition.

Archives use a fixed versioned ZIP layout, bounded stored entries, SHA-256 integrity checks, Zod metadata validation, an expected Kiwi schema, and bounded Kiwi inflation. Checksums detect corruption. Use archives from sources you trust.

Report suspected security issues through the repository’s private vulnerability-reporting channel when available. Include the browser and extension version and a sanitized fixture. Keep credentials and personal data out of public reports.
