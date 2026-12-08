import { once } from "node:events";
import { createServer } from "node:http";
import { importCapture } from "../../packages/snowy-engine/src/archive";
import { expect, test, archiveFrom, offlineFixture } from "./fixtures";

test("popup reports denied file access and settings persist across reloads", async ({
  extension,
}) => {
  await extension.setFileAccess(false);
  const popup = await extension.context.newPage();
  await popup.goto(`chrome-extension://${extension.id}/popup.html`);
  await expect(
    popup.getByRole("button", { name: "Full-page screenshot" }),
  ).toBeVisible();
  const local = await extension.context.newPage();
  await local.goto(offlineFixture);
  await local.bringToFront();
  const reply = await popup.evaluate(() =>
    chrome.runtime.sendMessage({ kind: "tab.action", action: "open" }),
  );
  expect(reply).toEqual({
    ok: false,
    error: expect.stringMatching(/Open a webpage|Allow access to file URLs/),
  });
  await popup.goto(`chrome-extension://${extension.id}/options.html`);
  await popup.getByLabel("Theme", { exact: true }).selectOption("dark");
  await expect(popup.locator("[data-theme=dark]")).toBeVisible();
  await expect
    .poll(() =>
      popup.evaluate(
        async () => (await chrome.storage.local.get("settings")).settings,
      ),
    )
    .toMatchObject({ theme: "dark" });
  await popup.reload();
  await expect(popup.locator("[data-theme=dark]")).toBeVisible();
});

test("selection, assets, full-page screenshot and responsive emulation", async ({
  extension,
}) => {
  await extension.setFileAccess();
  const page = await extension.context.newPage();
  await page.goto(offlineFixture);
  await extension.open(page);

  await page
    .getByRole("button", { name: "Figma actions", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Select multiple elements", exact: true })
    .click();
  await page.locator("#card-alpha h2").click();
  await page.locator("#card-beta h2").click();
  await expect(page.locator(".ss-selected")).toHaveCount(2);
  await page
    .getByRole("button", { name: "Capture selection (2)", exact: true })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: "Copied to Figma" }),
  ).toBeVisible();
  expect(
    (await importCapture(await archiveFrom(page))).scene.frames.map(
      (frame) => frame.name,
    ),
  ).toEqual(["h2", "h2"]);

  await extension.open(page, "select");
  await page.locator("#card-alpha h2").click();
  await expect(
    page.getByRole("status").filter({ hasText: "Copied to Figma" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Capture selection/ }),
  ).toHaveCount(0);
  expect(
    (await importCapture(await archiveFrom(page))).scene.frames,
  ).toHaveLength(1);

  await page.getByRole("button", { name: "Assets", exact: true }).click();
  await expect(page.getByText("Inline SVG", { exact: true })).toBeVisible();
  await expect(page.getByText(/landscape\.png$/)).toBeVisible();

  const originalWidth = await page.evaluate(() => innerWidth);
  await page.getByRole("button", { name: "Responsive", exact: true }).click();
  await page.getByRole("button", { name: "Desktop", exact: true }).click();
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(1440);
  await page.getByRole("button", { name: "Restore", exact: true }).click();
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(originalWidth);

  await page
    .getByRole("button", { name: "Screenshot actions", exact: true })
    .click();
  await page.getByRole("button", { name: "Full page", exact: true }).click();
  await expect(
    page.getByRole("img", { name: /Screenshot preview/ }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Screenshot actions", exact: true })
    .click();
  await page.getByRole("button", { name: "Select area", exact: true }).click();
  await page.mouse.move(80, 100);
  await page.mouse.down();
  await page.mouse.move(240, 190);
  await page.mouse.up();
  await expect(page.getByRole("img", { name: /160 by 90/ })).toBeVisible();

  await page
    .getByRole("button", { name: "Screenshot actions", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Select element", exact: true })
    .click();
  await page.locator("#card-alpha h2").click();
  await expect(
    page.getByRole("img", { name: /Screenshot preview/ }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Responsive", exact: true }).click();
  await page.getByRole("button", { name: "Desktop", exact: true }).click();
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(1440);
  await page
    .getByRole("button", { name: "Close SnowyShot", exact: true })
    .click();
  await expect(
    page.getByRole("toolbar", { name: "SnowyShot tools" }),
  ).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(originalWidth);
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
    await test.step("Start capture from the popup", () =>
      extension.open(page, "capture"));
    await expect(
      page.getByRole("status").filter({ hasText: "Copied to Figma" }),
    ).toBeVisible();
    const capture = await importCapture(await archiveFrom(page));
    expect(capture.scene.title).toBe("Localhost design fixture");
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
  await page
    .getByRole("button", { name: "Cancel capture", exact: true })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: "Capture cancelled." }),
  ).toBeVisible();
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
  await page.getByRole("button", { name: "Inspect", exact: true }).click();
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
  await page.getByRole("button", { name: "Typography", exact: true }).click();
  await first.hover();
  await expect(
    page.getByRole("button", { name: "Copy letter-spacing value" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Measure", exact: true }).click();
  await expect(page.locator(".ss-selected")).toHaveCount(0);
  await first.click();
  await second.hover();
  await expect(
    page.getByRole("region", { name: "Measure panel" }),
  ).toContainText("Horizontal / vertical");
  await second.click();
  await first.hover();
  await expect(page.locator(".ss-selected")).toHaveCount(1);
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
  await page.locator("#card-alpha h2").click();
  await expect(
    page.getByRole("status").filter({ hasText: "Color copied: rgb(" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Color formats" }).click();
  await expect(page.getByRole("button", { name: /^hsla\(/ })).toBeVisible();

  await page.getByRole("button", { name: "Contrast", exact: true }).click();
  await page.locator("#card-alpha h2").click();
  await expect(page.getByLabel("Foreground")).not.toHaveValue("");
  await page.getByLabel("Foreground").fill("#000");
  await page.getByLabel("Background").fill("#fff");
  await expect(page.getByText("21.00:1")).toBeVisible();

  await page.getByRole("button", { name: "Assets", exact: true }).click();
  const svg = page
    .getByRole("listitem")
    .filter({ hasText: "Inline SVG" })
    .first();
  const assetDownload = page.waitForEvent("download");
  await svg.getByRole("button", { name: "Download source" }).click();
  expect((await assetDownload).suggestedFilename()).toMatch(/\.svg$/);
  await svg.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Clear selection" }).click();
  await expect(svg.getByRole("checkbox")).not.toBeChecked();

  const screenDownload = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Screenshot viewport", exact: true })
    .click();
  expect((await screenDownload).suggestedFilename()).toMatch(/\.png$/);
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "Screenshot download started." }),
  ).toBeVisible();

  const grip = page.getByRole("button", { name: "Move toolbar" });
  await grip.focus();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowUp");
  const location = await grip.boundingBox();
  await page.reload();
  await extension.open(page);
  await expect.poll(() => grip.boundingBox()).toEqual(location);
  await page
    .getByRole("button", { name: "Figma actions", exact: true })
    .click();
  const primary = page.getByLabel("Primary Figma action");
  await primary.focus();
  await primary.press("End");
  await expect(primary).toHaveValue("last");
  await page
    .getByRole("button", { name: "Select one element", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Capture element to Figma", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await page.reload();
  await extension.open(page);
  await expect(
    page.getByRole("button", { name: "Capture element to Figma", exact: true }),
  ).toBeVisible();
  await extension.open(page, "toggle");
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
  await controller.goto(`chrome-extension://${extension.id}/popup.html`);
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
