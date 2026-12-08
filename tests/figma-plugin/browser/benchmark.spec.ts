import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { done, expect, fixture, test, walk, type TreeNode } from "./support";

/**
 * End-to-end timing through the real UI and the real main thread against the
 * mock Figma. The mock does no layout and no painting, so these numbers cover
 * SnowyShot's own work (sanitize, render in the frame, convert, validate,
 * transfer, build layers), not Figma's. Results are written to
 * test-results/figma-benchmark/results.json.
 */
const results: Record<string, unknown>[] = [];

const synthetic = (rows: number) => {
  const cards = Array.from(
    { length: rows },
    (_, i) =>
      `<div class="card"><h3>Item ${i}</h3><p>Description for item ${i} with some wrapped text to lay out.</p><button>Open ${i}</button></div>`,
  ).join("");
  return `<!doctype html><html><head><title>Synthetic ${rows}</title><style>
body{margin:0;font-family:sans-serif;background:#f6f7f9}
.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;padding:24px}
.card{background:#fff;border:1px solid #e3e5e8;border-radius:10px;padding:14px;box-shadow:0 1px 3px rgba(0,0,0,.08)}
h3{margin:0 0 6px;font-size:16px}p{margin:0 0 10px;font-size:13px;color:#555}
button{background:#2563eb;color:#fff;border:0;border-radius:6px;padding:6px 12px}
</style></head><body><div class="grid">${cards}</div></body></html>`;
};

const cases = [
  { label: "landing.html", html: () => fixture("landing.html") },
  { label: "dashboard.html", html: () => fixture("dashboard.html") },
  { label: "synthetic-100-cards", html: () => synthetic(100) },
  { label: "synthetic-400-cards", html: () => synthetic(400) },
];

for (const { label, html } of cases) {
  test(`benchmark: ${label}`, async ({ plugin }) => {
    const source = html();
    await plugin.start();
    const started = Date.now();
    await plugin.importFile(
      typeof source === "string" && source.startsWith("<")
        ? {
            name: `${label}.html`,
            mimeType: "text/html",
            buffer: Buffer.from(source),
          }
        : source,
    );
    await expect(done(plugin.ui)).toBeVisible({ timeout: 85_000 });
    const wallMs = Date.now() - started;
    const [root] = ((await plugin.tree()) as TreeNode).children as [TreeNode];
    let layers = 0;
    walk(root, () => layers++);
    const reported = await plugin.ui
      .locator("dl")
      .innerText()
      .catch(() => "");
    results.push({
      case: label,
      wallMs,
      layers,
      summary: reported.replace(/\s+/g, " "),
    });
    expect(layers).toBeGreaterThan(0);
  });
}

test.afterAll(async () => {
  const dir = resolve("test-results/figma-benchmark");
  await mkdir(dir, { recursive: true });
  await writeFile(
    resolve(dir, "results.json"),
    JSON.stringify(
      {
        note: "Mock Figma; excludes Figma's own layout and rendering.",
        node: process.version,
        results,
      },
      null,
      2,
    ),
  );
});
