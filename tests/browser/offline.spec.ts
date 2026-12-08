import { once } from "node:events";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { importCapture } from "../../packages/snowy-engine/src/archive";
import { inspectClipboard } from "../../packages/snowy-engine/src/clipboard";
import { expect, test, offlineFixture, archiveFrom } from "./fixtures";

test("file URL works offline with local CSS, JavaScript, fonts, vectors and image fills", async ({
  extension,
}) => {
  const { context, id } = extension;
  const outbound: string[] = [];
  context.on("request", (request) => {
    if (/^https?:/.test(request.url())) outbound.push(request.url());
  });
  await context.route(/^https?:/, (route) => route.abort());
  await context.setOffline(true);
  await extension.setFileAccess();
  const options = await context.newPage();
  await options.goto(`chrome-extension://${id}/options.html`);
  await options.getByLabel("Keep captures in the local library").check();

  const page = await context.newPage();
  await page.goto(offlineFixture);
  await expect(page.locator("#rendered")).toHaveText(
    "Rendered with local JavaScript",
  );
  await expect(page.frameLocator("iframe").locator("main")).toHaveText(
    "Local same-origin frame",
  );
  await extension.open(page);
  await page.getByRole("button", { name: "Inspect", exact: true }).click();
  await page.locator("#card-alpha h2").hover();
  await expect(
    page.getByRole("region", { name: "Inspect panel" }),
  ).toContainText("Padding");

  await page
    .getByRole("button", { name: "Capture full page to Figma", exact: true })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: "Copied to Figma" }),
  ).toBeVisible({ timeout: 30_000 });
  const file = await archiveFrom(page);
  const capture = await importCapture(file);
  const design = inspectClipboard(capture.bytes);
  const content = JSON.stringify(design.nodeChanges);
  expect(content).toContain("Rendered with local JavaScript");
  expect(content).toContain("বাংলা নকশা পরীক্ষা");
  expect(content).toContain("VECTOR");
  expect(content).toContain("GRADIENT_LINEAR");
  expect(content).toContain("DROP_SHADOW");
  expect(content).toContain("HORIZONTAL");
  expect(content).toContain("IMAGE");
  expect(content).toContain("Local shadow content");
  expect(content).toContain("Local same-origin frame");
  expect(capture.scene.counts.assets).toBeGreaterThanOrEqual(3);
  expect(capture.scene.counts.assetBytes).toBeGreaterThan(0);
  expect(content).not.toContain("fixture-secret");
  expect(capture.scene.fonts).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        family: "Noto Sans Bengali",
        resolution: "page",
      }),
    ]),
  );

  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const html = await page.evaluate(async () => {
    const items = await navigator.clipboard.read();
    return (
      await items
        .find((item) => item.types.includes("text/html"))
        ?.getType("text/html")
    )?.text();
  });
  expect(html).toMatch(/data-buffer/);

  await page
    .getByRole("button", { name: "Screenshot viewport", exact: true })
    .click();
  await expect(
    page.getByRole("img", { name: /Screenshot preview/ }),
  ).toBeVisible();

  await options.reload();
  await expect(
    options.getByText("Offline design fixture", { exact: true }),
  ).toBeVisible();
  await options.getByLabel("Import .snowyshot").setInputFiles({
    name: "offline.snowyshot",
    mimeType: "application/zip",
    buffer: Buffer.from(await file.arrayBuffer()),
  });
  await expect(
    options.getByText("Capture imported.", { exact: true }),
  ).toBeVisible();
  expect(outbound).toEqual([]);
});

test("captures self-contained files and an already loaded localhost page offline", async ({
  extension,
}, testInfo) => {
  test.skip(
    process.env.SNOWY_CDP_INSTALL !== "1",
    "Loopback activeTab requires the browser action harness.",
  );
  const html =
    "<!doctype html><title>Inline fixture</title><style>h1{color:#164968}</style><h1>Local offline content</h1>";
  const server = createServer((_, response) => {
    response.writeHead(200, { "Content-Type": "text/html" });
    response.end(html);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Loopback fixture unavailable");
  await extension.setFileAccess();
  const page = await extension.context.newPage();
  try {
    await page.goto(`http://127.0.0.1:${address.port}/`);
    await extension.activateBrowserAction(page);
    await extension.open(page, "inspect");
    await extension.context.setOffline(true);
    await page
      .getByRole("button", { name: "Capture full page to Figma", exact: true })
      .click();
    await expect(
      page.getByRole("status").filter({ hasText: "Copied to Figma" }),
    ).toBeVisible();
    const file = testInfo.outputPath("self-contained.html");
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, html);
    await page.goto(pathToFileURL(file).href);
    await extension.open(page, "select");
    await page.getByRole("heading", { name: "Local offline content" }).click();
    await expect(
      page.getByRole("status").filter({ hasText: "Copied to Figma" }),
    ).toBeVisible();
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
