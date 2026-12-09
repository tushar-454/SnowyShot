import { mkdir, readFile, writeFile } from "node:fs/promises";
import { PNG } from "pngjs";
import pixelmatch from "pixelmatch";
import { expect, test, offlineFixture, openMore } from "./fixtures";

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
  const opened = extension.context.waitForEvent("page");
  await page.getByRole("button", { name: "Screenshot", exact: true }).click();
  const preview = await opened;
  await expect(
    preview.getByRole("img", { name: /Screenshot, \d+ by \d+ pixels/ }),
  ).toBeVisible();
  await expect(page.locator('input[type="password"]')).toBeVisible();
  const download = preview.waitForEvent("download");
  await preview.getByRole("button", { name: "Download PNG" }).click();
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

test("toolbar and panels stay inside the viewport in light, dark and zoomed layouts", async ({
  extension,
}, testInfo) => {
  await extension.setFileAccess();
  const { context, id } = extension;
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${id}/popup.html`);
  const options = await context.newPage();
  await options.goto(`chrome-extension://${id}/options.html`);
  const page = await context.newPage();
  await page.goto(offlineFixture);
  await extension.open(page);
  const snapshot = async (target: typeof page, name: string) => {
    const path = testInfo.outputPath(`${name}.png`);
    if (target === popup)
      await target.locator(".ss-popup").screenshot({ path });
    else await target.screenshot({ path });
    await testInfo.attach(name, { path, contentType: "image/png" });
  };
  const fits = async () => {
    await expect
      .poll(() =>
        page.locator(".sb-dock, .sb-pop").evaluateAll((items) =>
          items.flatMap((item) => {
            const { left, right, top, bottom } = item.getBoundingClientRect();
            if (
              left >= 0 &&
              right <= innerWidth &&
              top >= 0 &&
              bottom <= innerHeight
            )
              return [];
            return [
              {
                className: item.className,
                left,
                right,
                top,
                bottom,
                innerWidth,
                innerHeight,
              },
            ];
          }),
        ),
      )
      .toEqual([]);
    expect(await page.getByRole("toolbar").count()).toBe(1);
    expect(await page.locator(".sb-dock").count()).toBe(1);
  };
  await snapshot(popup, "popup-light");
  const custom = page.getByRole("button", {
    name: "Capture element to Figma",
    exact: true,
  });
  await custom.hover();
  await expect(page.getByRole("tooltip")).toContainText("Custom");
  await expect(page.getByRole("tooltip")).toContainText("C");
  await snapshot(page, "toolbar-tooltip");
  await custom.click();
  await page.mouse.move(100, 100);
  await expect(page.getByText("Click to Capture")).toBeVisible();
  await fits();
  await snapshot(page, "capture-pick-light");
  await page.keyboard.press("Escape");
  await openMore(page, "Inspect CSS");
  await page.locator("#card-alpha h2").hover();
  await expect(
    page.getByRole("region", { name: "Inspect panel" }),
  ).toContainText("Padding");
  await snapshot(page, "inspector-light");
  await page.getByRole("button", { name: "Measure", exact: true }).click();
  await page.locator("#card-alpha h2").click();
  await page.locator("#card-beta h2").hover();
  await expect(page.locator(".ss-horizontal")).toBeVisible();
  await snapshot(page, "measurement-light");
  await page
    .getByRole("button", { name: "Asset grabber", exact: true })
    .click();
  const asset = page.getByRole("region", { name: "Asset Grabber" });
  await expect(asset.getByRole("tab", { name: /^SVG/ })).toBeVisible();
  await fits();
  await snapshot(page, "assets-light");
  const grid = await asset.locator(".sb-grid").evaluate((el) => ({
    width: el.clientWidth,
    scroll: el.scrollWidth,
  }));
  expect(grid.scroll, JSON.stringify(grid)).toBeLessThanOrEqual(grid.width);
  await page.keyboard.press("Escape");
  // The toolbar is dark for the system theme and only light on request.
  await expect(page.locator(".ss-app[data-theme=dark]")).toHaveCount(1);
  await options.getByLabel("Theme", { exact: true }).selectOption("light");
  await expect(page.locator(".ss-app[data-theme=light]")).toHaveCount(1);
  await snapshot(page, "toolbar-light-theme");
  await options.getByLabel("Theme", { exact: true }).selectOption("dark");
  await expect(page.locator(".ss-app[data-theme=dark]")).toHaveCount(1);
  await snapshot(options, "settings-dark");
  await page.setViewportSize({ width: 390, height: 620 });
  await page.getByRole("button", { name: "Responsive", exact: true }).click();
  await expect(
    page.locator("iframe[title='Page in device frame']"),
  ).toBeVisible();
  await fits();
  const handle = await page
    .getByRole("button", { name: "Move toolbar" })
    .boundingBox();
  if (!handle) throw new Error("Toolbar handle unavailable");
  await page.mouse.move(
    handle.x + handle.width / 2,
    handle.y + handle.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(23, 595, { steps: 6 });
  await page.mouse.up();
  await expect
    .poll(async () => (await page.locator(".sb-dock").boundingBox())?.x)
    .toBeLessThan(30);
  await fits();
  await snapshot(page, "responsive-dark-narrow");
  await options.evaluate(async (url) => {
    const [tab] = await chrome.tabs.query({ url });
    if (tab.id === undefined) throw new Error("Fixture tab unavailable");
    await chrome.tabs.setZoom(tab.id, 1.25);
  }, page.url());
  await expect.poll(() => page.evaluate(() => devicePixelRatio)).toBe(1.25);
  await fits();
  const closeVisible = await page
    .getByRole("button", { name: "Cancel", exact: true })
    .evaluate((button) => {
      const bounds = button.getBoundingClientRect();
      const root = button.getRootNode() as ShadowRoot;
      return button.contains(
        root.elementFromPoint(
          bounds.x + bounds.width / 2,
          bounds.y + bounds.height / 2,
        ),
      );
    });
  expect(closeVisible).toBe(true);
  await snapshot(page, "responsive-dark-zoomed");
  await page.bringToFront();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page
    .getByRole("button", { name: "Capture full page to Figma", exact: true })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: "Copied to Figma" }),
  ).toBeVisible();
  await snapshot(page, "capture-success-dark");
});
