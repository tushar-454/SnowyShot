import { done, expect, fixture, test, walk, type TreeNode } from "./support";

test("imports an uploaded HTML file as editable native layers and selects and zooms to the frame", async ({
  plugin,
}) => {
  await plugin.start();
  await plugin.importFile(fixture("landing.html"));
  await expect(done(plugin.ui)).toBeVisible({ timeout: 45_000 });

  const page = await plugin.tree();
  const roots = page.children ?? [];
  expect(roots).toHaveLength(1);
  const [root] = roots as [TreeNode];
  expect(root.type).toBe("FRAME");
  expect(root.name).toMatch(/Desktop 1440/);
  expect(root.w).toBe(1440);
  expect(root.props.layoutMode).toBe("VERTICAL");

  const kinds = new Map<string, number>();
  const text: string[] = [];
  walk(root, (n) => {
    kinds.set(n.type, (kinds.get(n.type) ?? 0) + 1);
    if (n.type === "TEXT") text.push(String(n.props.characters ?? ""));
  });
  expect(kinds.get("TEXT")).toBeGreaterThan(10);
  expect(kinds.get("VECTOR") ?? 0).toBeGreaterThan(0);
  expect([...kinds.keys()].some((k) => k === "FRAME")).toBe(true);
  // Bangla text survives with its characters intact.
  expect(text.join(" ")).toMatch(/[ঀ-৿]/);

  const log = await plugin.log();
  expect(log.some((entry) => entry.startsWith("zoom"))).toBe(true);
  expect(plugin.canaryHits).toEqual([]);
  expect(plugin.outbound).toEqual([]);
});

test("with auto layout off only the single-child page wrapper keeps a layout mode", async ({
  plugin,
}) => {
  await plugin.start();
  await plugin.ui
    .getByRole("region", { name: "Advanced settings" })
    .getByRole("button", { name: "Advanced settings" })
    .click();
  await plugin.ui.getByRole("switch", { name: "Auto layout" }).click();
  await plugin.importFile(fixture("landing.html"));
  await expect(done(plugin.ui)).toBeVisible({ timeout: 45_000 });
  const [root] = ((await plugin.tree()) as TreeNode).children as [TreeNode];
  // The wrapper holds exactly one full-size child, so positions are unaffected.
  expect(root.children).toHaveLength(1);
  const modes: unknown[] = [];
  for (const child of root.children ?? [])
    walk(child, (n) => n.props.layoutMode && modes.push(n.props.layoutMode));
  expect(modes).toEqual([]);
});
