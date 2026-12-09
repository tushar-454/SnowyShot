# Release

1. Run **pnpm install --frozen-lockfile**, **pnpm check**, and **pnpm audit --prod**.
2. Build with **pnpm build**. Run the Chromium E2E, offline and visual tests, then benchmark. Test Chrome and Brave.
3. Complete the real-paste checklist in [Testing](TESTING.md). Record any verification gaps.
4. Package with **pnpm zip** and **pnpm zip:firefox**. Inspect both archives for the versioned MV3 manifest, icons, bundled fonts, and licensing files. Run **pnpm test:firefox** against the Firefox ZIP.
5. Record both archive hashes, tested browser versions and limitations.

GitHub Actions checks the lockfile, runs browser tests, and uploads both ZIP artifacts. ZIP filenames and GitHub tags use the full root package version. Browser manifests use its numeric portion. On pushes to `main`, the release job attaches both ZIPs and `SHA256SUMS.txt` to the GitHub Release. The Firefox ZIP is an unsigned temporary add-on.

## Sign Firefox for normal installation

Mozilla signs the release as an unlisted add-on for distribution through GitHub. To reproduce the Firefox build from the release source, use Node 24.20.0 and the pnpm version in `package.json`, then run `pnpm install --frozen-lockfile` and `pnpm zip:firefox`.

1. Create [Mozilla Add-ons API credentials](https://addons.mozilla.org/developers/addon/api/key/). Set the JWT issuer and secret as GitHub Actions secrets named `AMO_JWT_ISSUER` and `AMO_JWT_SECRET`.
2. In GitHub Actions, run **Sign Firefox release** from `main` and enter an existing release tag such as `v1.1.0-build.42`. Choose one validated GitHub build for each numeric Firefox manifest version. Increment the root package version before submitting another build.
3. The workflow checks the published Firefox ZIP against its checksum, submits it with source from the same tag, and attaches the signed `snowyshot-<version>-firefox.xpi` and its `.sha256` file to that release.

If Mozilla's review takes longer than the signing job, find the version in the [AMO Developer Hub](https://addons.mozilla.org/developers/) and download its signed XPI once approved. Attach it to the release for the submitted build. The **signed-firefox** Actions artifact also keeps the XPI if attachment fails after signing.
