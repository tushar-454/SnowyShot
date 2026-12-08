const GAP = 120;

/**
 * Positions imported root frames beside existing page content without
 * overlapping it, or around the viewport center on an empty page.
 */
export function placeRoots(
  api: Pick<PluginAPI, "viewport">,
  roots: readonly FrameNode[],
  existing: readonly SceneNode[],
) {
  if (!roots.length) return;
  const total =
    roots.reduce((sum, root) => sum + root.width, 0) + GAP * (roots.length - 1);
  let x: number;
  let y: number;
  const visible = existing.filter((node) => node.width > 0 || node.height > 0);
  if (visible.length) {
    x = Math.max(...visible.map((node) => node.x + node.width)) + GAP;
    y = Math.min(...visible.map((node) => node.y));
  } else {
    const center = api.viewport.center;
    x = center.x - total / 2;
    y = center.y - Math.min(...roots.map((root) => root.height)) / 2;
  }
  x = Math.round(x);
  y = Math.round(y);
  for (const root of roots) {
    root.x = x;
    root.y = y;
    x += Math.round(root.width) + GAP;
  }
}
