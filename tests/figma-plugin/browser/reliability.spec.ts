import {
  done,
  expect,
  fixture,
  test,
  walk,
  type TreeNode,
  activity,
} from "./support";

const everyFont = ["Inter", "Noto Sans", "Noto Sans Bengali"];

test("a requested font that Figma never answers still ends in a finished import", async ({
  plugin,
}) => {
  test.setTimeout(150_000);
  // landing.html is set in Noto Sans, so that is the font that never answers.
  await plugin.start({ hangFonts: ["Noto Sans"] });
  await plugin.importFile(fixture("landing.html"));
  await expect(activity(plugin.ui, "Loading Figma fonts")).toBeVisible({
    timeout: 30_000,
  });
  // While fonts are pending the bar is never a full bar.
  const bar = plugin.ui.getByRole("progressbar");
  const now = await bar.getAttribute("aria-valuenow");
  expect(now === null || Number(now) < 100).toBe(true);
  await expect(done(plugin.ui)).toBeVisible({ timeout: 120_000 });
  const [root] = ((await plugin.tree()).children ?? []) as [TreeNode];
  let texts = 0;
  walk(root, (n) => {
    if (n.type === "TEXT") texts++;
  });
  expect(texts).toBeGreaterThan(10);
  await plugin.ui
    .getByRole("button", { name: "View conversion report" })
    .click();
  await expect(
    plugin.ui.getByText(/could not be loaded in Figma/),
  ).toBeVisible();
});

test("Cancel returns to a usable screen while every font call is hung", async ({
  plugin,
}) => {
  await plugin.start({
    hangFonts: everyFont,
    existing: [{ x: 0, y: 0, width: 300, height: 200 }],
  });
  const before = JSON.stringify(await plugin.tree());
  await plugin.importFile(fixture("landing.html"));
  await expect(activity(plugin.ui, "Loading Figma fonts")).toBeVisible({
    timeout: 30_000,
  });
  await plugin.ui.getByRole("button", { name: "Cancel" }).click();
  await expect(
    plugin.ui.getByRole("heading", { name: "Import cancelled" }),
  ).toBeVisible({ timeout: 8_000 });
  expect(JSON.stringify(await plugin.tree())).toBe(before);
  // A new import can start straight away.
  await plugin.ui.getByRole("button", { name: "Back" }).click();
  await expect(plugin.ui.getByText("Drop your HTML file")).toBeVisible();
});

test("a page whose phone screen is built by a script is reported as incomplete, not as a clean success", async ({
  plugin,
}) => {
  await plugin.start();
  await plugin.importFile(fixture("ios-prototype.html"));
  await expect(
    plugin.ui.getByRole("heading", { name: "Added, but it may be incomplete" }),
  ).toBeVisible({ timeout: 45_000 });
  await expect(
    plugin.ui.getByText(/#phoneScreen start empty/).first(),
  ).toBeVisible();
  const [root] = ((await plugin.tree()).children ?? []) as [TreeNode];
  const text: string[] = [];
  walk(root, (n) => {
    if (n.type === "TEXT") text.push(String(n.props.characters ?? ""));
  });
  expect(text.join(" ")).toContain("Prototype notes");
  // The script never ran, so nothing it would have drawn is in the design.
  expect(text.join(" ")).not.toContain("3 memos due");
  expect(plugin.canaryHits).toEqual([]);
});
