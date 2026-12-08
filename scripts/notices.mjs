import { execFileSync } from "node:child_process";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

async function generate({ scopes, extra, output }) {
  const packages = new Map();
  for (const scope of scopes) {
    const groups = JSON.parse(
      execFileSync(
        "pnpm",
        ["--filter", scope, "licenses", "list", "--prod", "--json"],
        { encoding: "utf8" },
      ),
    );
    for (const group of Object.values(groups)) {
      for (const item of group)
        for (const directory of item.paths) {
          packages.set(`${item.name}@${item.versions.join(",")}`, {
            ...item,
            directory,
          });
        }
    }
  }
  const tailwind = `${extra}/node_modules/tailwindcss`;
  const metadata = JSON.parse(
    await readFile(join(tailwind, "package.json"), "utf8"),
  );
  packages.set(`tailwindcss@${metadata.version}`, {
    directory: tailwind,
    license: metadata.license,
  });
  const sections = ["SnowyShot bundled dependency licenses"];
  for (const [id, item] of [...packages].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    const names = (await readdir(item.directory)).filter((name) =>
      /^(?:licen[cs]e|copying|notice)(?:[._-].*)?$/i.test(name),
    );
    const documents = await Promise.all(
      names.sort().map((name) => readFile(join(item.directory, name), "utf8")),
    );
    if (!documents.length) {
      const readme = (await readdir(item.directory)).find((name) =>
        /^readme(?:\.md)?$/i.test(name),
      );
      const text = readme
        ? await readFile(join(item.directory, readme), "utf8")
        : "";
      const index = text.search(/^#+\s*(?:license|licence|copyright)/im);
      if (index !== -1) documents.push(text.slice(index));
      else throw new Error(`No bundled license text found for ${id}.`);
    }
    const license =
      item.license === "(MIT OR GPL-3.0-or-later)"
        ? "MIT (selected from the dual license)"
        : item.license;
    sections.push(
      `${id}\nLicense: ${license}\n${documents.map((text) => text.trim()).join("\n\n")}`,
    );
  }
  await writeFile(
    output,
    `${sections.join("\n\n" + "-".repeat(60) + "\n\n")}\n`,
  );
}

await generate({
  scopes: ["@snowyshot/extension", "@snowyshot/engine"],
  extra: "apps/extension",
  output: "apps/extension/public/DEPENDENCY-LICENSES.txt",
});
await generate({
  scopes: ["@snowyshot/figma-plugin", "@snowyshot/engine"],
  extra: "apps/figma-plugin",
  output: "apps/figma-plugin/DEPENDENCY-LICENSES.txt",
});
