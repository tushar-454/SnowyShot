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
  await expect(popup.getByText("Disabled", { exact: true })).toBeVisible();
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
    .getByRole("button", { name: "Select elements", exact: true })
    .click();
  await page.locator("#card-alpha h2").click({ modifiers: ["Shift"] });
  await page.locator("#card-beta h2").click();
  await page
    .getByRole("button", { name: "Capture selection (2)", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Copy to Figma" }),
  ).toBeVisible();
  expect(
    (await importCapture(await archiveFrom(page))).scene.frames.map(
      (frame) => frame.name,
    ),
  ).toEqual(["h2", "h2"]);

  await page
    .getByRole("button", { name: "Select elements", exact: true })
    .click();
  await page.locator("#card-alpha h2").click();
  await page
    .getByRole("button", { name: "Capture selection (1)", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Copy to Figma" }),
  ).toBeVisible();
  expect(
    (await importCapture(await archiveFrom(page))).scene.frames,
  ).toHaveLength(1);

  await page.getByRole("button", { name: "Assets", exact: true }).click();
  await expect(page.getByText("Inline SVG", { exact: true })).toBeVisible();
  await expect(page.getByText(/landscape\.png$/)).toBeVisible();

  const originalWidth = await page.evaluate(() => innerWidth);
  await page.getByRole("button", { name: "Responsive", exact: true }).click();
  await page.getByRole("button", { name: "Desktop", exact: true }).click();
  await page
    .getByRole("button", { name: "Apply viewport", exact: true })
    .click();
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(1440);
  await page.getByRole("button", { name: "Restore", exact: true }).click();
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(originalWidth);

  await page.getByRole("button", { name: "Screenshot", exact: true }).click();
  await page.getByRole("button", { name: "Full page", exact: true }).click();
  await expect(
    page.getByRole("img", { name: /Screenshot preview/ }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Select area", exact: true }).click();
  await page.mouse.move(80, 100);
  await page.mouse.down();
  await page.mouse.move(240, 190);
  await page.mouse.up();
  await expect(page.getByRole("img", { name: /160 by 90/ })).toBeVisible();

  await page
    .getByRole("button", { name: "Select element", exact: true })
    .click();
  await page.locator("#card-alpha h2").click();
  await expect(
    page.getByRole("img", { name: /Screenshot preview/ }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Close SnowyShot", exact: true })
    .click();
  await expect(
    page.getByRole("toolbar", { name: "SnowyShot tools" }),
  ).toHaveCount(0);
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
      page.getByRole("button", { name: "Copy to Figma" }),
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
    page.getByRole("button", { name: "Full page", exact: true }),
  ).toBeEnabled();
  await expect(page.getByRole("button", { name: "Copy to Figma" })).toHaveCount(
    0,
  );
});
