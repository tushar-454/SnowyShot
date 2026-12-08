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
  await page
    .getByRole("button", { name: "Select element", exact: true })
    .click();
  await page.locator("#card-alpha h2").click();
  await expect(
    page.getByRole("region", { name: "Inspect panel" }),
  ).toContainText("Padding");

  await page.getByRole("button", { name: "Figma", exact: true }).click();
  await page.getByRole("button", { name: "Full page", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Copy to Figma", exact: true }),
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

  await page
    .getByRole("button", { name: "Copy to Figma", exact: true })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: "Figma design copied." }),
  ).toBeVisible();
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

  await page.getByRole("button", { name: "Screenshot", exact: true }).click();
  await page.getByRole("button", { name: "Viewport", exact: true }).click();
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
