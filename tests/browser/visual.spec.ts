import { mkdir, readFile, writeFile } from "node:fs/promises";
import { PNG } from "pngjs";
import pixelmatch from "pixelmatch";
import { expect, test, offlineFixture } from "./fixtures";

test.use({ cdpInstall: true });

test("viewport export matches the page pixels with private fields and toolbar hidden", async ({
  extension,
}, testInfo) => {
  await extension.setFileAccess();
  const page = await extension.context.newPage();
  await page.goto(offlineFixture);
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  const reference = PNG.sync.read(
    await page.screenshot({
      style: 'input[type="password"] { visibility: hidden !important; }',
    }),
  );
  await extension.activateBrowserAction(page);
  await extension.open(page);
  await page.getByRole("button", { name: "Screenshot", exact: true }).click();
  await page.getByRole("button", { name: "Viewport", exact: true }).click();
  await expect(
    page.getByRole("img", { name: /Screenshot preview/ }),
  ).toBeVisible();
  await expect(page.locator('input[type="password"]')).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save image", exact: true }).click();
  const actual = PNG.sync.read(await readFile(await (await download).path()));
  expect(actual.width).toBe(reference.width);
  expect(actual.height).toBe(reference.height);
  const difference = new PNG({ width: actual.width, height: actual.height });
  const different = pixelmatch(
    reference.data,
    actual.data,
    difference.data,
    actual.width,
    actual.height,
    { threshold: 0.1 },
  );
  const tolerance = reference.width * reference.height * 0.001;
  if (different >= tolerance) {
    await mkdir(testInfo.outputDir, { recursive: true });
    for (const [name, png] of [
      ["reference", reference],
      ["actual", actual],
      ["difference", difference],
    ] as const) {
      const path = testInfo.outputPath(`${name}.png`);
      await writeFile(path, PNG.sync.write(png));
      await testInfo.attach(name, { path, contentType: "image/png" });
    }
  }
  expect(different).toBeLessThan(tolerance);
});
