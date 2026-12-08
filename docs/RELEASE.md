# Release

1. Run **pnpm install --frozen-lockfile**, **pnpm check**, and **pnpm audit --prod**.
2. Build with **pnpm build**. Run the E2E, offline and visual tests, then benchmark. Test Chrome and Brave.
3. Complete the real-paste checklist in [Testing](TESTING.md). Record any verification gaps.
4. Package with **pnpm zip**. Inspect the archive for the MV3 manifest, icons, bundled fonts, and licensing files. Install the extracted build in a clean browser profile.
5. Record the archive hash, tested browser versions and limitations. Store submission requires separate authorization.

GitHub Actions checks the lockfile, runs project tests, and uploads a ZIP artifact. It uses read-only repository access and does not publish the extension.
