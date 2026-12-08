import { z } from "zod";

export const maxCaptureBytes = 32 * 1024 * 1024;
export const maxAssetBytes = 8 * 1024 * 1024;
export const maxElements = 12_000;

export const sceneSchema = z.strictObject({
  title: z.string().trim().min(1).max(200),
  created: z.iso.datetime(),
  frames: z
    .array(
      z.strictObject({
        name: z.string().max(200),
        x: z.number().finite(),
        y: z.number().finite(),
        width: z.number().positive().max(100_000),
        height: z.number().positive().max(100_000),
      }),
    )
    .min(1)
    .max(32),
  fonts: z
    .array(
      z.strictObject({
        family: z.string().max(200),
        weight: z.number(),
        italic: z.boolean(),
        resolution: z.enum(["page", "bundled", "fallback"]),
      }),
    )
    .max(512),
  warnings: z.array(z.string().max(350)).max(150),
  counts: z.strictObject({
    elements: z.number().int().nonnegative().max(maxElements),
    layers: z
      .number()
      .int()
      .positive()
      .max(maxElements * 16),
    assets: z.number().int().nonnegative().max(maxElements),
    assetBytes: z.number().int().nonnegative().max(maxCaptureBytes).default(0),
  }),
  durationMs: z.number().finite().nonnegative(),
});

export type Scene = z.infer<typeof sceneSchema>;

export interface Capture {
  scene: Scene;
  bytes: Uint8Array<ArrayBuffer>;
}

export function captureBounds(element: Element, fullPage: boolean) {
  const rect = element.getBoundingClientRect();
  const root = element.ownerDocument.documentElement;
  return {
    width: Math.ceil(
      fullPage
        ? Math.max(root.clientWidth, root.scrollWidth, element.scrollWidth)
        : rect.width,
    ),
    height: Math.ceil(
      fullPage
        ? Math.max(root.clientHeight, root.scrollHeight, element.scrollHeight)
        : rect.height,
    ),
  };
}

export function elementName(element: Element) {
  return (
    element.getAttribute("aria-label") ||
    element.id ||
    element.tagName.toLowerCase()
  )
    .trim()
    .slice(0, 200);
}
