import { once } from "node:events";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { importCapture } from "../../packages/snowy-engine/src/archive";
import { inspectClipboard } from "../../packages/snowy-engine/src/clipboard";
import {
  toNativeScene,
  type KiwiDocument,
} from "../../packages/snowy-engine/src/native";
import {
  expect,
  test,
  offlineFixture,
  archiveFrom,
  openMore,
} from "./fixtures";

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
  await openMore(page, "Inspect CSS");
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

  const shotTab = context.waitForEvent("page");
  await page.getByRole("button", { name: "Screenshot", exact: true }).click();
  await expect(
    (await shotTab).getByRole("img", { name: /Screenshot, \d+ by \d+ pixels/ }),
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

test("a packaged extension captures wrapped notification text offline", async ({
  extension,
}, testInfo) => {
  const { context } = extension;
  const outbound: string[] = [];
  context.on("request", (request) => {
    if (/^https?:/.test(request.url())) outbound.push(request.url());
  });
  await context.route(/^https?:/, (route) => route.abort());
  await context.setOffline(true);
  await extension.setFileAccess();
  const page = await context.newPage();
  await page.goto(
    pathToFileURL(resolve("tests/fixtures/offline/text-wrap.html")).href,
  );
  await extension.open(page, "select");
  await page.locator("#narrow").click({ position: { x: 6, y: 6 } });
  await expect(
    page.getByRole("status").filter({ hasText: "Copied to Figma" }),
  ).toBeVisible();
  const archive = await archiveFrom(page);
  await testInfo.attach("notification.snowyshot", {
    body: Buffer.from(await archive.arrayBuffer()),
    contentType: "application/zip",
  });
  const capture = await importCapture(archive);
  const document = inspectClipboard(capture.bytes);
  const native = toNativeScene(document as unknown as KiwiDocument);
  expect(
    native.nodes.filter(
      (node) => node.type === "TEXT" && node.characters.startsWith("Tonight:"),
    ),
  ).toMatchObject([
    {
      characters: "Tonight: Sheet-pan sausage &\npeppers",
      width: 284,
      height: 45,
    },
  ]);
  expect(outbound).toEqual([]);
});

test("editable Figma captures preserve transparent wrappers, glows and timeline dots offline", async ({
  extension,
}, testInfo) => {
  const { context } = extension;
  const outbound: string[] = [];
  context.on("request", (request) => {
    if (/^https?:/.test(request.url())) outbound.push(request.url());
  });
  await context.route(/^https?:/, (route) => route.abort());
  await context.setOffline(true);
  await extension.setFileAccess();
  const page = await context.newPage();
  await page.goto(
    pathToFileURL(resolve("tests/fixtures/offline/fidelity.html")).href,
  );
  const reference = testInfo.outputPath("browser-reference.png");
  await mkdir(testInfo.outputDir, { recursive: true });
  await page.screenshot({ path: reference });
  await testInfo.attach("browser-reference", {
    path: reference,
    contentType: "image/png",
  });
  await extension.open(page);
  const read = async (name: string) => {
    await expect(
      page.getByRole("status").filter({ hasText: "Copied to Figma" }),
    ).toBeVisible();
    const archive = await archiveFrom(page);
    const path = testInfo.outputPath(`${name}.snowyshot`);
    await writeFile(path, new Uint8Array(await archive.arrayBuffer()));
    await testInfo.attach(name, { path, contentType: "application/zip" });
    const capture = await importCapture(archive);
    const doc = inspectClipboard(capture.bytes) as unknown as KiwiDocument;
    const { scene, nodes } = toNativeScene(doc);
    const root = nodes[scene.roots[0] ?? -1];
    expect(root?.type).toBe("FRAME");
    return {
      doc,
      nodes,
      root,
      meta: capture.scene,
      warnings: capture.scene.warnings,
    };
  };
  const select = async (selector: string) => {
    await extension.open(page, "select");
    await page.locator(selector).click({ position: { x: 6, y: 6 } });
  };

  await select("article");
  const panel = await read("panel");
  expect(panel.root).toMatchObject({ fills: [] });
  expect(
    panel.nodes.some(
      (node) =>
        "effects" in node &&
        node.effects.some(
          (effect) => effect.type === "LAYER_BLUR" && effect.radius === 48,
        ),
    ),
  ).toBe(false);

  await select('section[aria-label="Campaign"]');
  const section = await read("shared-container");
  expect(section.root).toMatchObject({
    fills: [],
    clips: false,
    name: "Campaign (SnowyShot — Local file)",
  });
  expect(section.warnings).not.toContain(
    "Some CSS-generated pseudo-elements were omitted.",
  );
  const byBlur = (type: string, radius: number) =>
    section.nodes.findIndex(
      (node) =>
        "effects" in node &&
        node.effects.some(
          (effect) => effect.type === type && effect.radius === radius,
        ),
    );
  const glass = byBlur("BACKGROUND_BLUR", 24);
  expect(glass).toBeGreaterThan(0);
  expect(section.nodes[glass]).toMatchObject({
    fills: [expect.objectContaining({ type: "SOLID", opacity: 0.25 })],
    radii: [18, 18, 18, 18],
  });
  for (const radius of [48, 36]) {
    const glow = byBlur("LAYER_BLUR", radius);
    expect(glow).toBeGreaterThan(0);
    expect(glow).toBeLessThan(glass);
    expect(section.nodes[glow]?.parent).toBe(section.nodes[glass]?.parent);
  }
  const dots = section.nodes.filter(
    (node) => node.name === "::before" && node.width === 10,
  );
  expect(dots).toHaveLength(4);
  for (const dot of dots) {
    expect(dot.transform[2]).toBe(-20);
    const row = section.nodes[dot.parent];
    expect(dot.transform[5]).toBeCloseTo(((row?.height ?? 0) - 10) / 2, 0);
    expect(row).toMatchObject({
      fills: [
        expect.objectContaining({
          type: "SOLID",
          opacity: 1,
          color: { r: 1, g: 1, b: 1, a: 1 },
        }),
      ],
    });
  }
  const text = section.nodes.find(
    (node) =>
      node.type === "TEXT" && node.characters === "Editable blurred text",
  );
  expect(text?.parent).toBe(byBlur("LAYER_BLUR", 4));
  expect(section.nodes[text!.parent]).toMatchObject({ fills: [] });
  expect(byBlur("LAYER_BLUR", 6)).toBeGreaterThan(0);
  expect(section.nodes[byBlur("LAYER_BLUR", 6)]).toMatchObject({
    fills: [expect.objectContaining({ type: "IMAGE" })],
  });

  await select(".preview-panel");
  const preview = await read("preview-panel");
  expect(preview.warnings).toContain(
    "The surrounding container has a decorative blur. Select that container to include the glow.",
  );
  expect(
    preview.doc.nodeChanges.flatMap((node) => node.effects ?? []),
  ).not.toEqual(
    expect.arrayContaining([expect.objectContaining({ radius: 100 })]),
  );

  await select("#backlink-samples");
  const banner = await read("backlink-banner");
  expect(banner.meta.title).toBe("Backlink examples");
  expect(banner.meta.frames[0]?.name).toBe(
    "Backlink examples (SnowyShot — Local file)",
  );
  expect(banner.doc.nodeChanges[2]).toMatchObject({
    name: banner.meta.frames[0]?.name,
    frameMaskDisabled: true,
  });
  const kiwiNodes = banner.doc.nodeChanges;
  const panelLayer = kiwiNodes.find((node) =>
    node.name?.includes("preview-panel"),
  );
  expect(panelLayer?.parentIndex).toBeDefined();
  for (const [name, radius, spread] of [
    ["::before", 100, 50],
    ["::after", 400, 40],
  ] as const) {
    const glow = kiwiNodes.find(
      (node) =>
        node.name === name &&
        node.effects?.some((effect) => effect.radius === radius),
    );
    expect(glow).toMatchObject({
      frameMaskDisabled: true,
      effects: [{ type: "FOREGROUND_BLUR", radius, visible: true }],
      parentIndex: { guid: panelLayer?.parentIndex?.guid },
    });
    expect(
      glow!.parentIndex!.position < panelLayer!.parentIndex!.position,
    ).toBe(true);
    expect(
      kiwiNodes.find(
        (node) => node.parentIndex?.guid.localID === glow?.guid.localID,
      ),
    ).toMatchObject({
      fillPaints: [expect.objectContaining({ type: "SOLID" })],
      effects: [expect.objectContaining({ type: "DROP_SHADOW", spread })],
    });
  }
  const clip = kiwiNodes.find((node) => node.name?.includes("#authored-clip"));
  expect(clip?.frameMaskDisabled).toBe(false);
  expect(
    kiwiNodes.find(
      (node) => node.parentIndex?.guid.localID === clip?.guid.localID,
    ),
  ).toMatchObject({
    name: "::before",
    effects: [{ type: "FOREGROUND_BLUR", radius: 16, visible: true }],
    fillPaints: [expect.objectContaining({ type: "IMAGE" })],
  });
  const glassLayer = kiwiNodes.find(
    (node) => node.name === "div#transparent-glass",
  );
  expect(glassLayer).toMatchObject({
    frameMaskDisabled: true,
    effects: [{ type: "BACKGROUND_BLUR", radius: 5, visible: true }],
    fillPaints: [
      expect.objectContaining({
        type: "SOLID",
        opacity: expect.closeTo(0.001, 5),
      }),
    ],
  });

  const fullPage = async () => {
    await page
      .getByRole("button", { name: "Capture full page to Figma", exact: true })
      .click();
  };
  await fullPage();
  expect((await read("transparent-page")).root).toMatchObject({
    fills: [],
    clips: true,
    name: "Capture fidelity (SnowyShot — Local file)",
  });
  await page.addStyleTag({
    content: "body { background: rgb(12 34 56 / 50%); }",
  });
  await fullPage();
  const body = await read("body-canvas");
  expect(body.root).toMatchObject({
    fills: [expect.objectContaining({ type: "SOLID", opacity: 0.5 })],
  });
  expect(
    body.nodes.find((node) => node.parent === body.root?.id),
  ).toMatchObject({ fills: [] });
  await page.addStyleTag({ content: "html { background: #fff; }" });
  await fullPage();
  const html = await read("html-canvas");
  expect(html.root).toMatchObject({
    fills: [
      expect.objectContaining({
        type: "SOLID",
        opacity: 1,
        color: { r: 1, g: 1, b: 1, a: 1 },
      }),
    ],
  });
  expect(
    html.nodes.find((node) => node.parent === html.root?.id),
  ).toMatchObject({
    fills: [expect.objectContaining({ type: "SOLID", opacity: 0.5 })],
  });
  expect(outbound).toEqual([]);
});
