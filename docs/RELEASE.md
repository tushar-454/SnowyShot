# Release

1. Run **pnpm install --frozen-lockfile**, **pnpm check**, and **pnpm audit --prod**.
2. Build with **pnpm build**. Run the Chromium E2E, offline and visual tests, then benchmark. Test Chrome and Brave.
3. Complete the real-paste checklist in [Testing](TESTING.md). Record any verification gaps.
4. Package with **pnpm zip** and **pnpm zip:firefox**. Inspect both archives for the versioned MV3 manifest, icons, bundled fonts, and licensing files. Run **pnpm test:firefox** against the Firefox ZIP.
5. Record both archive hashes, tested browser versions and limitations.

GitHub Actions checks the lockfile, runs browser tests, and uploads both ZIP artifacts. ZIP filenames and GitHub tags use the full root package version. Browser manifests use its numeric portion. On pushes to `main`, the release job attaches both ZIPs and `SHA256SUMS.txt` to the GitHub Release. The Firefox ZIP is an unsigned temporary add-on.
