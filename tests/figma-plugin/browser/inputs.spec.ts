import {
  done,
  expect,
  fixture as fixtureFile,
  makeZip,
  test,
  walk,
  type TreeNode,
} from "./support";

const page = (title: string, extra = "") =>
  `<!doctype html><html><head><title>${title}</title><link rel="stylesheet" href="css/site.css"></head><body><h1>${title}</h1>${extra}</body></html>`;
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR4nGP8z8Dwn4EIwMTAMEoBABzRAgPSZM6zAAAAAElFTkSuQmCC",
  "base64",
);

test("pasted HTML code imports", async ({ plugin }) => {
  await plugin.start();
  await plugin.ui.getByRole("tab", { name: "HTML code" }).click();
  await plugin.ui
    .getByRole("textbox")
    .fill(
      "<!doctype html><title>Pasted</title><h1 style='color:#c00'>Pasted heading</h1>",
    );
  await plugin.ui.getByRole("button", { name: /^Import/ }).click();
  await expect(done(plugin.ui)).toBeVisible({ timeout: 45_000 });
  const texts: string[] = [];
  walk(
    (await plugin.tree()) as TreeNode,
    (n) => n.type === "TEXT" && texts.push(String(n.props.characters)),
  );
  expect(texts).toContain("Pasted heading");
});

test("a website ZIP with several pages shows a picker and resolves local CSS and images", async ({
  plugin,
}) => {
  await plugin.start();
  await plugin.importFile({
    name: "site.zip",
    mimeType: "application/zip",
    buffer: makeZip({
      "index.html": page(
        "Home",
        '<img src="img/dot.png" width="40" height="40" alt="dot"><a href="about.html">About</a>',
      ),
      "about.html": page("About"),
      "css/site.css": "h1{color:#0a7d3b;font-size:36px}",
      "img/dot.png": new Uint8Array(png),
    }),
  });
  await expect(
    plugin.ui.getByRole("heading", { name: "Choose pages to import" }),
  ).toBeVisible({ timeout: 20_000 });
  await plugin.ui.getByRole("button", { name: /^Import/ }).click();
  await expect(done(plugin.ui)).toBeVisible({ timeout: 45_000 });
  const found = { text: false, image: false };
  const tree = (await plugin.tree()) as TreeNode;
  walk(tree, (n) => {
    if (n.type === "TEXT" && n.props.characters === "Home") found.text = true;
    if (n.fills?.some((paint) => paint.type === "IMAGE")) found.image = true;
  });
  expect(found).toEqual({ text: true, image: true });
  expect(plugin.outbound).toEqual([]);
});

test("a non-HTML file gets an actionable error and nothing is imported", async ({
  plugin,
}) => {
  await plugin.start();
  await plugin.importFile({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await expect(plugin.ui.getByText(/HTML|ZIP|\.snowyshot/).first()).toBeVisible(
    { timeout: 15_000 },
  );
  expect((await plugin.tree()).children ?? []).toHaveLength(0);
});

test("cancelling while Figma fonts load leaves existing content untouched", async ({
  plugin,
}) => {
  await plugin.start({
    existing: [{ x: 0, y: 0, width: 300, height: 200 }],
    gate: "fonts",
  });
  const before = JSON.stringify(await plugin.tree());
  await plugin.importFile({
    name: "a.html",
    mimeType: "text/html",
    buffer: Buffer.from("<!doctype html><h1>Hello</h1>"),
  });
  await expect(
    plugin.ui.locator('li[aria-current="step"]', {
      hasText: "Loading Figma fonts",
    }),
  ).toBeVisible({ timeout: 30_000 });
  await plugin.ui.getByRole("button", { name: "Cancel" }).click();
  await plugin.page.evaluate(() => window.host.release());
  await expect(
    plugin.ui.getByRole("heading", { name: "Import cancelled" }),
  ).toBeVisible({ timeout: 30_000 });
  expect(JSON.stringify(await plugin.tree())).toBe(before);
});

test("cancelling after layers exist rolls every created layer back", async ({
  plugin,
}) => {
  await plugin.start({
    existing: [{ x: 0, y: 0, width: 300, height: 200 }],
    gate: "vectors",
  });
  const before = JSON.stringify(await plugin.tree());
  await plugin.importFile(fixtureFile("landing.html"));
  await expect(
    plugin.ui.locator('li[aria-current="step"]', {
      hasText: "Creating native layers",
    }),
  ).toBeVisible({ timeout: 30_000 });
  // Layers are being created now: the page has more than the pre-existing frame.
  await expect
    .poll(async () => ((await plugin.tree()).children ?? []).length, {
      timeout: 15_000,
    })
    .toBeGreaterThan(1);
  await plugin.ui.getByRole("button", { name: "Cancel" }).click();
  await plugin.page.evaluate(() => window.host.release());
  await expect(
    plugin.ui.getByRole("heading", { name: "Import cancelled" }),
  ).toBeVisible({ timeout: 30_000 });
  expect(JSON.stringify(await plugin.tree())).toBe(before);
});
