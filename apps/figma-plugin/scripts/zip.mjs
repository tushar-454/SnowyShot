import { zipSync } from "fflate";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

// Packages dist/ into a reproducible ZIP: sorted entries, fixed timestamps.
const root = resolve(import.meta.dirname, "..");
const dist = resolve(root, "dist");
const manifest = JSON.parse(
  await readFile(resolve(dist, "manifest.json"), "utf8"),
);
const pkg = JSON.parse(await readFile(resolve(root, "package.json"), "utf8"));
const names = [
  "manifest.json",
  manifest.main,
  manifest.ui,
  "LICENSE.txt",
  "THIRD-PARTY-LICENSES.txt",
].sort();
const files = {};
for (const name of names)
  files[name] = [
    new Uint8Array(await readFile(resolve(dist, name))),
    { mtime: new Date("2026-01-01T00:00:00Z"), level: 9 },
  ];
const out = resolve(root, "artifacts");
await mkdir(out, { recursive: true });
const target = resolve(out, `snowyshot-figma-plugin-${pkg.version}.zip`);
const bytes = zipSync(files);
await writeFile(target, bytes);
const sha = createHash("sha256").update(bytes).digest("hex");
await writeFile(`${target}.sha256`, `${sha}  ${target.split("/").pop()}\n`);
console.log(
  `${target}\nsha256 ${sha}\n${bytes.length} bytes, ${names.length} files`,
);
