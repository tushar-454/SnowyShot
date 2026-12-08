# Contributing

Use Node.js 24 LTS and the repository’s pinned pnpm version. Run **pnpm install --frozen-lockfile** and **pnpm check**. Build and run the browser suites affected by the change.

Use focused Conventional Commits. In a writable Git checkout, the installed hooks check commit messages and format and lint staged files.

Include a reproducible local HTML fixture for conversion regressions. Record the browser, viewport and device pixel ratio. Report browser screenshot accuracy separately from rendering inside Figma.

Confirm dependency package exports, browser support and licenses before upgrading. Regenerate the dependency notice with **pnpm licenses:generate**.
