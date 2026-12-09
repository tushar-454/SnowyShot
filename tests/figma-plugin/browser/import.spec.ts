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

test("HTML import preserves a wrapped notification title as editable text", async ({
  plugin,
}) => {
  await plugin.start();
  await plugin.importFile(fixture("../../fixtures/offline/text-wrap.html"));
  await expect(done(plugin.ui)).toBeVisible({ timeout: 45_000 });
  const titles: TreeNode[] = [];
  walk(await plugin.tree(), (node) => {
    if (
      node.type === "TEXT" &&
      String(node.props.characters).startsWith("Tonight:")
    )
      titles.push(node);
  });
  expect(titles).toMatchObject([
    {
      w: 284,
      props: {
        characters: "Tonight: Sheet-pan sausage &\npeppers",
        textAutoResize: "HEIGHT",
      },
    },
    {
      props: {
        characters: "Tonight: Sheet-pan sausage & peppers",
        textAutoResize: "WIDTH_AND_HEIGHT",
      },
    },
  ]);
  expect(plugin.outbound).toEqual([]);
});

test("HTML import keeps ellipsis and line-clamp text truncated inside its card", async ({
  plugin,
}) => {
  await plugin.start();
  await plugin.importFile(fixture("truncation.html"));
  await expect(done(plugin.ui)).toBeVisible({ timeout: 45_000 });
  const text = new Map<string, TreeNode>();
  walk(await plugin.tree(), (node) => {
    if (node.type === "TEXT")
      text.set(String(node.props.characters).slice(0, 12), node);
  });
  // The one-line ellipsis stays the card's width instead of spilling out of it.
  const meals = text.get("For Sausage ");
  expect(meals?.w).toBeLessThanOrEqual(220);
  expect(meals?.props).toMatchObject({
    textAutoResize: "NONE",
    textTruncation: "ENDING",
  });
  // The clamp keeps its two-line limit.
  expect(text.get("A long descr")?.props).toMatchObject({
    textAutoResize: "HEIGHT",
    textTruncation: "ENDING",
    maxLines: 2,
  });
  // Ordinary text is untouched.
  const label = text.get("Plain label");
  expect(label?.props.textTruncation).toBeUndefined();
  expect(label?.props.textAutoResize).toBe("WIDTH_AND_HEIGHT");
  expect(plugin.outbound).toEqual([]);
});

test("imports a transparent page with native glass, glows and timeline dots", async ({
  plugin,
}) => {
  await plugin.start();
  await plugin.importFile(fixture("../../fixtures/offline/fidelity.html"));
  await expect(done(plugin.ui)).toBeVisible({ timeout: 45_000 });
  const root = (await plugin.tree()).children?.[0];
  expect(root).toMatchObject({ fills: [] });
  const nodes: TreeNode[] = [];
  if (root) walk(root, (node) => nodes.push(node));
  expect(
    nodes.filter((node) => node.name === "::before" && node.w === 10),
  ).toHaveLength(4);
  expect(
    nodes.some((node) =>
      node.effects?.some((effect) => effect.type === "BACKGROUND_BLUR"),
    ),
  ).toBe(true);
  expect(
    nodes.filter((node) =>
      node.effects?.some((effect) => effect.type === "LAYER_BLUR"),
    ).length,
  ).toBeGreaterThanOrEqual(3);
  for (const [name, width, radius, spread] of [
    ["::before", 130, 100, 50],
    ["::after", 100, 400, 40],
  ] as const) {
    const glow = nodes.find((node) => node.name === name && node.w === width);
    expect(glow?.effects).toContainEqual(
      expect.objectContaining({ type: "LAYER_BLUR", radius }),
    );
    expect(glow?.props.clipsContent).toBe(false);
    expect(glow?.children?.[0]).toMatchObject({
      effects: [expect.objectContaining({ type: "DROP_SHADOW", spread })],
    });
  }
  const transparentGlass = nodes.find(
    (node) => node.name === "div#transparent-glass",
  );
  expect(transparentGlass?.effects).toContainEqual(
    expect.objectContaining({ type: "BACKGROUND_BLUR", radius: 5 }),
  );
  expect(transparentGlass?.fills).toEqual([
    expect.objectContaining({ opacity: expect.closeTo(0.001, 5) }),
  ]);
  expect(plugin.canaryHits).toEqual([]);
  expect(plugin.outbound).toEqual([]);
});
