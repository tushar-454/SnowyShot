import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import {
  done,
  expect,
  fixture,
  makeZip,
  readFixture,
  test,
  type Plugin,
} from "./support";

/**
 * Captures the real plugin UI in the states a user meets, at several window
 * sizes and in both themes, and checks layout invariants. Screenshots go to
 * test-results/figma-ui and are reviewed by eye (see docs/FIGMA_PLUGIN_TESTING.md).
 */
const out = resolve("test-results/figma-ui");
const sizes = {
  default: [420, 560],
  small: [340, 460],
  large: [440, 600],
} as const;

async function shot(plugin: Plugin, name: string) {
  await mkdir(out, { recursive: true });
  await plugin.page
    .locator("#plugin-ui")
    .screenshot({ path: resolve(out, `${name}.png`) });
  // Nothing may overflow the plugin window horizontally or hide behind the footer.
  const overflow = await plugin.ui.locator("main").evaluate((main) => ({
    horizontal: main.scrollWidth - main.clientWidth,
    offscreen: Array.from(main.querySelectorAll("*")).filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && (r.right > window.innerWidth + 1 || r.left < -1);
    }).length,
  }));
  expect(overflow, `${name} overflows the window`).toEqual({
    horizontal: 0,
    offscreen: 0,
  });
}

const dark = (plugin: Plugin) =>
  plugin.page
    .locator("#plugin-ui")
    .elementHandle()
    .then((h) => h!.contentFrame())
    .then((f) =>
      f!.evaluate(() => document.documentElement.classList.add("figma-dark")),
    );

for (const [label, [width, height]] of Object.entries(sizes)) {
  test(`home screen at ${label} size, light and dark`, async ({ plugin }) => {
    await plugin.start();
    await plugin.page.evaluate(
      ([w, h]) => window.host.resize(w!, h!),
      [width, height],
    );
    await shot(plugin, `home-${label}-light`);
    await dark(plugin);
    await shot(plugin, `home-${label}-dark`);
  });
}

test("drag over, code tab and input error states", async ({ plugin }) => {
  await plugin.start();
  await plugin.ui
    .getByRole("button", { name: /Drop your HTML file/ })
    .dispatchEvent("dragenter");
  await expect(plugin.ui.getByText("Release to import")).toBeVisible();
  await shot(plugin, "home-drag-over");
  await plugin.ui.getByRole("tab", { name: "HTML code" }).click();
  await plugin.ui
    .getByRole("textbox")
    .fill(
      "<!doctype html><title>Code</title><h1>Pasted</h1><script>x()</script>",
    );
  await shot(plugin, "code-tab-filled");
  await plugin.ui.getByRole("tab", { name: "Upload" }).click();
  await plugin.importFile({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("x"),
  });
  await expect(plugin.ui.getByText(/not supported/i)).toBeVisible();
  await shot(plugin, "home-input-error");
  await dark(plugin);
  await shot(plugin, "home-input-error-dark");
});

test("processing state with real progress, in both themes", async ({
  plugin,
}) => {
  await plugin.start({ gate: "fonts" });
  await plugin.importFile(fixture("landing.html"));
  await expect(
    plugin.ui.locator('li[aria-current="step"]', {
      hasText: "Loading Figma fonts",
    }),
  ).toBeVisible({ timeout: 30_000 });
  await shot(plugin, "processing-light");
  await dark(plugin);
  await shot(plugin, "processing-dark");
  await plugin.ui.getByRole("button", { name: "Cancel" }).click();
  await plugin.page.evaluate(() => window.host.release());
  await expect(
    plugin.ui.getByRole("heading", { name: "Import cancelled" }),
  ).toBeVisible();
  await shot(plugin, "cancelled");
});

test("completed state at three sizes and in dark, with the report open", async ({
  plugin,
}) => {
  const html = (await readFixture("malicious.html")).replaceAll(
    "__CANARY__",
    String(plugin.canaryPort),
  );
  await plugin.start();
  await plugin.importFile({
    name: "index.html",
    mimeType: "text/html",
    buffer: Buffer.from(html),
  });
  await expect(done(plugin.ui)).toBeVisible({ timeout: 45_000 });
  await shot(plugin, "done-default-light");
  await plugin.ui
    .getByRole("button", { name: "View conversion report" })
    .click();
  await shot(plugin, "done-report-open");
  await plugin.page.evaluate(() => window.host.resize(340, 460));
  await shot(plugin, "done-report-small");
  await plugin.page.evaluate(() => window.host.resize(440, 600));
  await dark(plugin);
  await shot(plugin, "done-report-large-dark");
});

test("completed state without warnings", async ({ plugin }) => {
  await plugin.start();
  await plugin.importFile(fixture("pricing.html"));
  await expect(done(plugin.ui)).toBeVisible({ timeout: 45_000 });
  await shot(plugin, "done-clean-light");
  await dark(plugin);
  await shot(plugin, "done-clean-dark");
});

test("completed state with many warnings and a very long file name", async ({
  plugin,
}) => {
  const html = (await readFixture("malicious.html")).replaceAll(
    "__CANARY__",
    String(plugin.canaryPort),
  );
  await plugin.start();
  await plugin.importFile({
    name: `${"extremely-long-project-name-".repeat(6)}index.html`,
    mimeType: "text/html",
    buffer: Buffer.from(html),
  });
  await expect(done(plugin.ui)).toBeVisible({ timeout: 45_000 });
  await plugin.ui
    .getByRole("button", { name: "View conversion report" })
    .click();
  await shot(plugin, "done-many-warnings-long-name");
});

test("failed state after a rollback", async ({ plugin }) => {
  await plugin.start({ failAtEnd: true });
  await plugin.importFile(fixture("landing.html"));
  await expect(
    plugin.ui.getByRole("button", { name: "Try again" }),
  ).toBeVisible({ timeout: 45_000 });
  await shot(plugin, "failed");
  await plugin.ui
    .getByRole("button", { name: /Technical details|Show technical details/i })
    .click();
  await shot(plugin, "failed-details");
  await dark(plugin);
  await shot(plugin, "failed-details-dark");
});

test("advanced settings and font mapping", async ({ plugin }) => {
  await plugin.start();
  await plugin.ui
    .getByRole("region", { name: "Advanced settings" })
    .getByRole("button", { name: "Advanced settings" })
    .click();
  await shot(plugin, "advanced-open");
  await plugin.ui.getByLabel("Font used in the page").fill("Playfair Display");
  await plugin.ui.getByLabel("Figma font to use instead").fill("Noto Sans");
  await plugin.ui.getByRole("button", { name: "Add font mapping" }).click();
  await shot(plugin, "advanced-font-mapping");
  await plugin.page.evaluate(() => window.host.resize(340, 460));
  await shot(plugin, "advanced-small");
  await dark(plugin);
  await shot(plugin, "advanced-small-dark");
});

test("page chooser and review screens", async ({ plugin }) => {
  await plugin.start();
  await plugin.importFile({
    name: "site.zip",
    mimeType: "application/zip",
    buffer: makeZip({
      "index.html": "<!doctype html><title>Home</title><h1>Home</h1>",
      "about.html": "<!doctype html><title>About</title><h1>About</h1>",
      "pricing/index.html":
        "<!doctype html><title>Pricing</title><h1>Pricing</h1>",
    }),
  });
  await expect(
    plugin.ui.getByRole("heading", { name: "Choose pages to import" }),
  ).toBeVisible();
  await shot(plugin, "pages-chooser");
  await dark(plugin);
  await shot(plugin, "pages-chooser-dark");
});
