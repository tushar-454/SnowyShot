import { once } from "node:events";
import { createServer } from "node:http";
import { importCapture } from "../../packages/snowy-engine/src/archive";
import {
  expect,
  test,
  archiveFrom,
  offlineFixture,
  openMore,
} from "./fixtures";

test("the browser action reports denied file access and settings persist across reloads", async ({
  extension,
}) => {
  await extension.setFileAccess(false);
  const local = await extension.context.newPage();
  await local.goto(offlineFixture);
  await extension.activateBrowserAction(local);
  // Nothing is injected, and the icon explains why instead of throwing.
  await expect.poll(() => extension.badge(local)).toBe("!");
  await expect(
    local.getByRole("toolbar", { name: "SnowyShot tools" }),
  ).toHaveCount(0);
  const options = await extension.context.newPage();
  await options.goto(`chrome-extension://${extension.id}/options.html`);
  await options.getByLabel("Theme", { exact: true }).selectOption("dark");
  await expect(options.locator("[data-theme=dark]")).toBeVisible();
  await expect
    .poll(() =>
      options.evaluate(
        async () => (await chrome.storage.local.get("settings")).settings,
      ),
    )
    .toMatchObject({ theme: "dark" });
  await options.reload();
  await expect(options.locator("[data-theme=dark]")).toBeVisible();
});

test("selection, assets, full-page screenshot and responsive emulation", async ({
  extension,
}) => {
  await extension.setFileAccess();
  const page = await extension.context.newPage();
  await page.goto(offlineFixture);
  await extension.open(page);

  const custom = page.getByRole("button", {
    name: "Capture element to Figma",
    exact: true,
  });
  await custom.click();
  await page.locator("#card-alpha h2").click({ modifiers: ["Shift"] });
  await page.locator("#card-beta h2").click({ modifiers: ["Shift"] });
  await expect(page.locator(".ss-selected")).toHaveCount(2);
  await page.getByRole("button", { name: "Capture (2)", exact: true }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Copied to Figma" }),
  ).toBeVisible();
  expect(
    (await importCapture(await archiveFrom(page))).scene.frames.map(
      (frame) => frame.name,
    ),
  ).toEqual([
    "Alpha (SnowyShot — Local file)",
    "Beta (SnowyShot — Local file)",
  ]);

  // One click on the tool and one on the element copies it straight away.
  await expect(custom).toHaveAttribute("aria-pressed", "false");
  await custom.click();
  await page.locator("#card-alpha h2").click();
  await expect(
    page.getByRole("status").filter({ hasText: "Copied to Figma" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /^Capture \(/ })).toHaveCount(
    0,
  );
  const single = await importCapture(await archiveFrom(page));
  expect(single.scene.title).toBe("Alpha");
  expect(single.scene.frames.map((frame) => frame.name)).toEqual([
    "Alpha (SnowyShot — Local file)",
  ]);

  await page
    .getByRole("button", { name: "Asset grabber", exact: true })
    .click();
  const grabber = page.getByRole("region", { name: "Asset Grabber" });
  await expect(
    grabber.getByRole("tab", { name: /^SVG \(\d+\)/ }),
  ).toBeVisible();
  await expect(
    grabber.getByRole("tab", { name: /^IMG \(\d+\)/ }),
  ).toBeVisible();
  await grabber.getByRole("tab", { name: /^All/ }).click();
  await expect(
    grabber.getByRole("checkbox", { name: /^Select Image/ }).first(),
  ).toBeAttached();
  await page.keyboard.press("Escape");
  await expect(grabber).toHaveCount(0);

  // The responsive frame renders a copy of the page; the page itself is
  // never resized or emulated, so nothing needs restoring.
  const originalWidth = await page.evaluate(() => innerWidth);
  await page.getByRole("button", { name: "Responsive", exact: true }).click();
  const frame = page.locator("iframe[title='Page in device frame']");
  await expect(frame).toBeVisible();
  await expect
    .poll(async () => (await frame.boundingBox())?.width)
    .toBeGreaterThan(100);
  await page.getByRole("button", { name: /^Device:/ }).click();
  await page.getByRole("menuitem", { name: /^Desktop/ }).click();
  await expect(frame).toHaveCSS("width", "1440px");
  await page.getByRole("button", { name: "Capture whole frame" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Copied to Figma" }),
  ).toBeVisible();
  // The responsive bar has no More tools button; details come from the chip.
  await page
    .getByRole("button", { name: "Capture details", exact: true })
    .click();
  expect(
    (await importCapture(await archiveFrom(page))).scene.frames.map(
      (frame) => frame.name,
    ),
  ).toEqual(["Offline design fixture (SnowyShot — Local file)"]);
  expect(await page.evaluate(() => innerWidth)).toBe(originalWidth);
  // Escape closes the details panel first, then the frame.
  await page.keyboard.press("Escape");
  await expect(page.getByRole("region", { name: "Figma panel" })).toHaveCount(
    0,
  );
  await expect(async () => {
    await page.keyboard.press("Escape");
    await expect(frame).toHaveCount(0, { timeout: 1_000 });
  }).toPass({ timeout: 10_000 });

  // The screenshot tool opens a preview tab holding the image.
  const preview = extension.context.waitForEvent("page");
  await page.getByRole("button", { name: "Screenshot", exact: true }).click();
  const shotTab = await preview;
  await expect(shotTab).toHaveURL(/screenshot\.html\?id=/);
  await expect(
    shotTab.getByRole("heading", { name: /SnowyShot Screenshot/ }),
  ).toBeVisible();
  await expect(
    shotTab.getByRole("img", { name: /Screenshot, \d+ by \d+ pixels/ }),
  ).toBeVisible();
  await expect(
    shotTab.getByRole("button", { name: "Copy to Figma" }),
  ).toBeVisible();
  await expect(
    shotTab.getByRole("button", { name: "Download PNG" }),
  ).toBeVisible();
  await expect(
    shotTab.getByRole("button", { name: "Download PDF" }),
  ).toBeVisible();
  const pdf = shotTab.waitForEvent("download");
  await shotTab.getByRole("button", { name: "Download PDF" }).click();
  expect((await pdf).suggestedFilename()).toMatch(/\.pdf$/);
  await shotTab.close();
  await page.bringToFront();

  await page.getByRole("button", { name: "Screenshot", exact: true }).click({
    button: "right",
  });
  await page
    .getByRole("menuitem", { name: "Select area", exact: true })
    .click();
  await page.mouse.move(80, 100);
  await page.mouse.down();
  await page.mouse.move(240, 190);
  await page.mouse.up();
  await expect(
    page.getByRole("status").filter({ hasText: "Screenshot opened" }),
  ).toBeVisible();
  for (const other of extension.context.pages())
    if (other.url().includes("screenshot.html")) await other.close();

  await page.bringToFront();
  await page.getByRole("button", { name: "More tools", exact: true }).click();
  await page
    .getByRole("menuitem", { name: "Close extension", exact: true })
    .click();
  await expect(
    page.getByRole("toolbar", { name: "SnowyShot tools" }),
  ).toHaveCount(0);
  expect(await page.evaluate(() => innerWidth)).toBe(originalWidth);
});

test("the browser action grants activeTab on localhost without a host grant", async ({
  extension,
}) => {
  test.skip(
    process.env.SNOWY_CDP_INSTALL !== "1",
    "The browser-action test requires Chrome's browser-level DevTools install mode.",
  );
  const server = createServer((_, response) => {
    response.writeHead(200, { "Content-Type": "text/html" });
    response.end(
      "<!doctype html><title>Localhost design fixture</title><main><h1>Localhost content</h1></main>",
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Fixture server did not bind a loopback port.");
    const page = await extension.context.newPage();
    await test.step("Open loopback fixture", () =>
      page.goto(`http://127.0.0.1:${address.port}/`, { timeout: 9_000 }));
    await test.step("Run the browser action", () =>
      extension.activateBrowserAction(page));
    await test.step("Capture the full page", () =>
      extension.open(page, "capture"));
    await expect(
      page.getByRole("status").filter({ hasText: "Copied to Figma" }),
    ).toBeVisible();
    const capture = await importCapture(await archiveFrom(page));
    expect(capture.scene.title).toBe("Localhost design fixture");
    expect(capture.scene.frames[0]?.name).toBe(
      "Localhost design fixture (SnowyShot — 127.0.0.1)",
    );
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

test("cancelling a large capture leaves the toolbar ready for another capture", async ({
  extension,
}) => {
  await extension.setFileAccess();
  const page = await extension.context.newPage();
  await page.goto(offlineFixture);
  await page.evaluate(() => {
    const section = document.querySelector(".below");
    const tree = document.createDocumentFragment();
    for (let i = 0; i < 6000; i++) tree.append(document.createElement("div"));
    section?.append(tree);
  });
  await extension.open(page, "capture");
  // The engine blocks the page for long stretches. Skip Playwright's
  // stability wait, which needs animation frames, so the click lands while
  // the capture is still running.
  await page
    .getByRole("button", { name: "Cancel capture", exact: true })
    .click({ force: true });
  await expect(
    page.getByRole("status").filter({ hasText: "Capture cancelled." }),
  ).toBeVisible({ timeout: 30_000 });
  await expect(
    page.getByRole("button", {
      name: "Capture full page to Figma",
      exact: true,
    }),
  ).toBeEnabled();
  await expect(page.getByRole("button", { name: "Copy to Figma" })).toHaveCount(
    0,
  );
});

test("inspect and measure activate directly, switch cleanly and preserve page clicks", async ({
  extension,
}) => {
  await extension.setFileAccess();
  const page = await extension.context.newPage();
  await page.goto(offlineFixture);
  await extension.open(page);
  const first = page.locator("#card-alpha h2");
  const second = page.locator("#card-beta h2");
  await page.evaluate(() => {
    document
      .querySelector("#card-alpha h2")
      ?.addEventListener(
        "click",
        () => (document.body.dataset.clicked = "yes"),
      );
  });
  await openMore(page, "Inspect CSS");
  await first.hover();
  await expect(
    page.getByRole("button", { name: "Copy font-family value" }),
  ).toBeVisible();
  await first.click();
  await expect(
    page.getByRole("button", { name: "Resume hovering" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Screenshot element", exact: true }),
  ).toBeVisible();
  await expect(page.locator("body")).not.toHaveAttribute("data-clicked", "yes");
  await openMore(page, "Design tokens");
  await page
    .getByRole("button", { name: "Extract design tokens", exact: true })
    .click();
  await expect(
    page.getByRole("textbox", { name: "Filter design tokens" }),
  ).toBeVisible();
  const tokenDownload = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Export design tokens", exact: true })
    .click();
  expect((await tokenDownload).suggestedFilename()).toBe(
    "snowyshot-tokens.json",
  );
  await openMore(page, "Typography");
  await first.hover();
  await expect(
    page.getByRole("button", { name: "Copy letter-spacing value" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Measure", exact: true }).click();
  await expect(page.locator(".ss-selected")).toHaveCount(0);
  await first.click();
  await second.hover();
  await expect(page.locator(".ss-horizontal")).toBeVisible();
  await second.click();
  await first.hover();
  await expect(page.locator(".ss-highlight")).not.toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.locator(".ss-highlight")).toHaveCount(0);
  await first.click();
  await expect(page.locator("body")).toHaveAttribute("data-clicked", "yes");
});

test("download, color preferences, contrast and toolbar position work across repeated actions", async ({
  extension,
}) => {
  await extension.setFileAccess();
  const { context, id } = extension;
  const options = await context.newPage();
  await options.goto(`chrome-extension://${id}/options.html`);
  await options.getByLabel("Color copy format").selectOption("RGB");
  await options.getByLabel("Screenshot output").selectOption("download");
  await expect
    .poll(() =>
      options.evaluate(
        async () => (await chrome.storage.local.get("settings")).settings,
      ),
    )
    .toMatchObject({
      colorFormat: "RGB",
      screenshotOutput: "download",
    });
  const page = await context.newPage();
  await page.goto(offlineFixture);
  await extension.open(page, "color");
  // A real activation lets the native EyeDropper open, which cannot be driven
  // here. Sample an element instead; this also releases the pixel picker.
  await page
    .getByRole("button", { name: "Sample element", exact: true })
    .click();
  await page.locator("#card-alpha h2").click();
  await expect(
    page.getByRole("status").filter({ hasText: "Color copied: rgb(" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /^hsla\(/ })).toBeVisible();

  await openMore(page, "Contrast");
  await page.locator("#card-alpha h2").click();
  await expect(page.getByLabel("Foreground")).not.toHaveValue("");
  await page.getByLabel("Foreground").fill("#000");
  await page.getByLabel("Background").fill("#fff");
  await expect(page.getByText("21.00:1")).toBeVisible();

  await page
    .getByRole("button", { name: "Asset grabber", exact: true })
    .click();
  const grabber = page.getByRole("region", { name: "Asset Grabber" });
  await expect(grabber.getByRole("tab", { name: /^SVG/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  const assetDownload = page.waitForEvent("download");
  await grabber
    .getByRole("button", { name: "Download", exact: true })
    .first()
    .click();
  expect((await assetDownload).suggestedFilename()).toMatch(/\.svg$/);
  const pick = grabber.getByRole("checkbox", { name: /^Select SVG/ }).first();
  await pick.check();
  await expect(
    grabber.getByRole("button", { name: /^Download \(1\)/ }),
  ).toBeEnabled();
  await grabber.getByLabel("Select All").check();
  await grabber.getByLabel("Select All").uncheck();
  await expect(pick).not.toBeChecked();
  await expect(
    grabber.getByRole("button", { name: /^Download \(0\)/ }),
  ).toBeDisabled();
  await page.keyboard.press("Escape");

  const screenDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Screenshot", exact: true }).click();
  expect((await screenDownload).suggestedFilename()).toMatch(/\.png$/);
  await expect(
    page.getByRole("status").filter({ hasText: "Screenshot saved" }),
  ).toBeVisible();

  // Wait for the bar to settle back to its idle width before measuring it.
  await expect(
    page.getByRole("button", { name: "More tools", exact: true }),
  ).toBeVisible();
  const grip = page.getByRole("link", { name: "Visit GitHub" });
  await grip.focus();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowUp");
  // Measure from the bottom edge: a download bar can change the viewport height.
  const place = async () => {
    const box = await grip.boundingBox();
    const height = await page.evaluate(() => innerHeight);
    return box && { x: box.x, below: height - box.y };
  };
  const location = await place();
  await page.reload();
  await extension.open(page);
  await expect.poll(place).toEqual(location);
  await page.getByRole("button", { name: "More tools", exact: true }).click();
  await page.getByRole("switch", { name: "Measure" }).click();
  await expect(
    page.getByRole("button", { name: "Measure", exact: true }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.reload();
  await extension.open(page);
  await expect(
    page.getByRole("button", { name: "Capture element to Figma", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Measure", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "More tools", exact: true }).click();
  await page.getByRole("switch", { name: "Measure" }).click();
  await expect(
    page.getByRole("button", { name: "Measure", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await extension.command(page, "toggle");
  await expect(page.getByRole("toolbar")).toHaveCount(0);
});

test("failed clipboard writes expose one retry and never report success early", async ({
  extension,
}, testInfo) => {
  await extension.setFileAccess();
  const page = await extension.context.newPage();
  await page.goto(offlineFixture);
  await extension.open(page);
  const controller = await extension.context.newPage();
  await controller.goto(`chrome-extension://${extension.id}/options.html`);
  const denyClipboard = (deny: boolean) =>
    controller.evaluate(
      async ({ url, deny }) => {
        const [tab] = await chrome.tabs.query({ url });
        if (tab.id === undefined) throw new Error("Fixture tab unavailable");
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          args: [deny],
          func: (deny: boolean) => {
            if (deny) {
              Object.defineProperty(navigator, "clipboard", {
                configurable: true,
                value: undefined,
              });
              Object.defineProperty(document, "execCommand", {
                configurable: true,
                value: () => false,
              });
            } else {
              Reflect.deleteProperty(navigator, "clipboard");
              Reflect.deleteProperty(document, "execCommand");
            }
          },
        });
      },
      { url: page.url(), deny },
    );
  await denyClipboard(true);
  await page.bringToFront();
  await page
    .getByRole("button", { name: "Capture full page to Figma", exact: true })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: "Clipboard unavailable" }),
  ).toBeVisible();
  await expect(
    page.getByRole("status").filter({ hasText: "Copied to Figma" }),
  ).toHaveCount(0);
  const retry = page.getByRole("button", {
    name: "Copy to Figma",
    exact: true,
  });
  await expect(retry).toHaveCount(1);
  await page.screenshot({ path: testInfo.outputPath("clipboard-error.png") });
  await testInfo.attach("clipboard-error", {
    path: testInfo.outputPath("clipboard-error.png"),
    contentType: "image/png",
  });
  await denyClipboard(false);
  await retry.click();
  await expect(
    page.getByRole("status").filter({ hasText: "Copied to Figma" }),
  ).toBeVisible();
});
