import { readFile } from "node:fs/promises";
import { done, expect, fixture, test, walk, type TreeNode } from "./support";

test("the shipped manifest allows no network access and no extra document access", async () => {
  const manifest = JSON.parse(
    await readFile("apps/figma-plugin/dist/manifest.json", "utf8"),
  );
  expect(manifest.networkAccess).toEqual({ allowedDomains: ["none"] });
  expect(manifest.documentAccess).toBe("dynamic-page");
  expect(manifest.editorType).toEqual(["figma"]);
  expect(manifest.permissions).toBeUndefined();
  expect(manifest.enableProposedApi).toBeUndefined();
});

test("the main thread bundle uses no DOM, eval or network APIs", async () => {
  const code = await readFile("apps/figma-plugin/dist/code.js", "utf8");
  expect(code).not.toMatch(
    /\bdocument\.|\bwindow\b|\beval\(|new Function\(|XMLHttpRequest|\bfetch\(|WebSocket/,
  );
});

test("converts embedded CSS, SVG, base64 images and Bangla text with the network cut off", async ({
  plugin,
}) => {
  await plugin.start();
  // After the plugin has loaded, everything outside the page is unreachable.
  await plugin.page.context().setOffline(true);
  await plugin.page
    .context()
    .route(/^https?:\/\/(?!localhost)/, (route) => route.abort());
  await plugin.importFile(fixture("offline.html"));
  await expect(done(plugin.ui)).toBeVisible({ timeout: 45_000 });

  const [root] = ((await plugin.tree()) as TreeNode).children as [TreeNode];
  const text: string[] = [];
  const paints = new Set<string>();
  const effects = new Set<string>();
  const kinds = new Set<string>();
  walk(root, (n) => {
    kinds.add(n.type);
    if (n.type === "TEXT") text.push(String(n.props.characters));
    for (const paint of n.fills ?? []) paints.add(paint.type);
    for (const effect of n.effects ?? []) effects.add(effect.type);
  });
  expect(text.join("\n")).toContain("Everything is embedded");
  expect(text.join("\n")).toContain("বাংলা নকশা পরীক্ষা");
  expect(kinds.has("VECTOR")).toBe(true);
  expect([...paints]).toEqual(
    expect.arrayContaining(["SOLID", "GRADIENT_LINEAR", "IMAGE"]),
  );
  expect(effects.has("DROP_SHADOW")).toBe(true);
  expect(plugin.outbound).toEqual([]);
  expect(plugin.canaryHits).toEqual([]);
});
