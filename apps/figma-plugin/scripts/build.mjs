import { build } from "vite";
import {
  copyFile,
  mkdir,
  readFile,
  rm,
  writeFile,
  stat,
} from "node:fs/promises";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const dist = resolve(root, "dist");
const watch = process.argv.includes("--watch");

const version = JSON.parse(
  await readFile(resolve(root, "package.json"), "utf8"),
).version;

async function once() {
  // One id for all three bundles of this build, so they can verify each other.
  process.env.SNOWYSHOT_BUILD_ID = `${version}-${Date.now().toString(36)}`;
  await rm(dist, { recursive: true, force: true });
  await mkdir(dist, { recursive: true });
  await build({ configFile: resolve(root, "vite.main.config.ts"), root });
  await build({ configFile: resolve(root, "vite.frame.config.ts"), root });
  await build({ configFile: resolve(root, "vite.config.ts"), root });
  await copyFile(resolve(root, "dist-main/code.js"), resolve(dist, "code.js"));
  await copyFile(resolve(root, "dist-ui/ui.html"), resolve(dist, "ui.html"));
  const manifest = JSON.parse(
    await readFile(resolve(root, "manifest.json"), "utf8"),
  );
  await writeFile(
    resolve(dist, "manifest.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  await copyFile(resolve(root, "../../LICENSE"), resolve(dist, "LICENSE.txt"));
  const notices = await Promise.all(
    [
      ["Fonts", "../extension/public/fonts/NOTICES.txt"],
      ["Figit", "../extension/public/FIGIT-LICENSE.txt"],
      ["Dependencies", "DEPENDENCY-LICENSES.txt"],
    ].map(
      async ([title, file]) =>
        `# ${title}\n\n${(await readFile(resolve(root, file), "utf8")).trim()}`,
    ),
  );
  await writeFile(
    resolve(dist, "THIRD-PARTY-LICENSES.txt"),
    `${notices.join("\n\n" + "=".repeat(60) + "\n\n")}\n`,
  );
  for (const file of [manifest.main, manifest.ui])
    await stat(resolve(dist, file));
  await rm(resolve(root, "dist-main"), { recursive: true, force: true });
  await rm(resolve(root, "dist-ui"), { recursive: true, force: true });
  await rm(resolve(root, "dist-frame"), { recursive: true, force: true });
  const sizes = await Promise.all(
    ["code.js", "ui.html"].map(
      async (f) =>
        `${f} ${((await stat(resolve(dist, f))).size / 1024).toFixed(0)} KB`,
    ),
  );
  console.log(
    `Built ${sizes.join(", ")} -> ${dist} (build ${process.env.SNOWYSHOT_BUILD_ID})`,
  );
}

await once();
if (watch) {
  const { watch: fsWatch } = await import("node:fs");
  let timer;
  fsWatch(resolve(root, "src"), { recursive: true }, () => {
    clearTimeout(timer);
    timer = setTimeout(() => once().catch((e) => console.error(e)), 250);
  });
  console.log("Watching src/ for changes…");
}
