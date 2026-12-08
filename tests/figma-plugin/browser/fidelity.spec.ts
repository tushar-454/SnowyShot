import { mkdir, writeFile, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";
import { replicaHtml } from "./replica";
import { done, expect, fixture, test, type TreeNode } from "./support";

/**
 * Scene fidelity: imports each fixture with auto layout off (so every layer
 * has an absolute position without Figma's layout engine), draws the imported
 * layers back as HTML, and compares that picture with the page itself.
 * It measures what the importer hands to Figma, not Figma's rendering.
 */
const fixtures = [
  { name: "landing.html", scheme: "light" },
  { name: "offline.html", scheme: "light" },
  { name: "pricing.html", scheme: "light" },
  { name: "dashboard.html", scheme: "light" },
  { name: "form.html", scheme: "light" },
  { name: "dark.html", scheme: "dark" },
] as const;

// Both renderings use the same system font so the metric reflects geometry,
// not font substitution (Figma never has a page's web fonts).
const systemFont = (html: string) =>
  html.replace(/font-family\s*:[^;}]+/g, "font-family:sans-serif");
const threshold = Number(process.env.SNOWY_FIDELITY_MIN ?? 0.97);

for (const { name, scheme } of fixtures) {
  test(`scene fidelity: ${name}`, async ({ plugin }, testInfo) => {
    const html = systemFont(await readFile(fixture(name), "utf8"));
    await plugin.start();
    await plugin.ui
      .getByRole("region", { name: "Advanced settings" })
      .getByRole("button", { name: "Advanced settings" })
      .click();
    await plugin.ui.getByRole("switch", { name: "Auto layout" }).click();
    if (scheme === "dark")
      await plugin.ui
        .getByRole("switch", { name: "Dark color scheme" })
        .click();
    await plugin.importFile({
      name,
      mimeType: "text/html",
      buffer: Buffer.from(html),
    });
    await expect(done(plugin.ui)).toBeVisible({ timeout: 60_000 });

    const [root] = ((await plugin.tree()) as TreeNode).children as [TreeNode];
    const images = await plugin.page.evaluate(() => window.host.images());
    const context = plugin.page.context();

    const replica = await context.newPage();
    await replica.setViewportSize({
      width: Math.ceil(root.w),
      height: Math.max(1, Math.ceil(root.h)),
    });
    const replicaSource = replicaHtml(
      root,
      images,
      /<html[^>]*\blang="([^"]+)"/i.exec(html)?.[1],
    );
    await mkdir(resolve("test-results/figma-fidelity"), {
      recursive: true,
    });
    await writeFile(
      resolve(
        "test-results/figma-fidelity",
        name.replace(/\.html$/, ".replica.html"),
      ),
      replicaSource,
    );
    await replica.setContent(replicaSource);
    const actual = PNG.sync.read(await replica.screenshot({ fullPage: true }));

    const reference = await context.newPage();
    await reference.emulateMedia({ colorScheme: scheme });
    await reference.setViewportSize({ width: 1440, height: 900 });
    await reference.setContent(html);
    await reference.evaluate(() => document.fonts.ready);
    const expected = PNG.sync.read(
      await reference.screenshot({ fullPage: true }),
    );

    const width = Math.min(actual.width, expected.width);
    const height = Math.min(actual.height, expected.height);
    const crop = (png: PNG) => {
      const out = new PNG({ width, height });
      PNG.bitblt(png, out, 0, 0, width, height, 0, 0);
      return out;
    };
    const a = crop(actual);
    const e = crop(expected);
    const diff = new PNG({ width, height });
    const different = pixelmatch(e.data, a.data, diff.data, width, height, {
      threshold: 0.1,
    });
    const similarity = 1 - different / (width * height);

    await mkdir(resolve("test-results/figma-fidelity"), {
      recursive: true,
    });
    const base = resolve(
      "test-results/figma-fidelity",
      name.replace(/\.html$/, ""),
    );
    await writeFile(`${base}.expected.png`, PNG.sync.write(e));
    await writeFile(`${base}.actual.png`, PNG.sync.write(a));
    await writeFile(`${base}.diff.png`, PNG.sync.write(diff));
    const record = {
      fixture: name,
      similarity: Number(similarity.toFixed(4)),
      different,
      pixels: width * height,
      sizeMatch:
        actual.width === expected.width && actual.height === expected.height,
      replica: [actual.width, actual.height],
      reference: [expected.width, expected.height],
    };
    await writeFile(`${base}.json`, JSON.stringify(record, null, 2));
    testInfo.annotations.push({
      type: "fidelity",
      description: JSON.stringify(record),
    });
    console.log("FIDELITY", JSON.stringify(record));
    expect(similarity).toBeGreaterThanOrEqual(threshold);
  });
}
