import { z } from "zod";
import type { CoverageReport } from "./audit";

export const maxCaptureBytes = 32 * 1024 * 1024;
export const maxAssetBytes = 8 * 1024 * 1024;
export const maxElements = 60_000;

const short = (max: number) => z.string().max(max);
const count = z.number().int().nonnegative().max(1_000_000);

/**
 * Compact result of the coverage audit: how many visibly rendered source
 * elements reached the Figma document, and which ones did not. Optional so
 * scenes and archives written before the audit existed stay valid.
 */
export const coverageSchema = z.strictObject({
  /** Visibly rendered elements, pseudo-elements and text runs that were checked. */
  eligible: count,
  /** Eligible items represented natively, rasterized or by a labelled placeholder. */
  represented: count,
  /** `represented / eligible`, 1 when nothing was eligible. */
  ratio: z.number().min(0).max(1),
  categories: z.strictObject({
    native: count,
    text: count,
    vector: count,
    image: count,
    raster: count,
    synthetic: count,
    placeholder: count,
    hidden: count,
    unrepresented: count,
  }),
  unrepresented: z
    .array(
      z.strictObject({
        selector: short(200),
        tag: short(40),
        reason: short(160),
      }),
    )
    .max(25),
  geometry: z.strictObject({
    compared: count,
    mismatched: count,
    worst: z
      .array(
        z.strictObject({
          selector: short(200),
          dx: z.number().finite(),
          dy: z.number().finite(),
          dw: z.number().finite(),
          dh: z.number().finite(),
        }),
      )
      .max(10),
  }),
});

export type Coverage = z.infer<typeof coverageSchema>;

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
  coverage: coverageSchema.optional(),
});

export type Scene = z.infer<typeof sceneSchema>;

export interface Capture {
  scene: Scene;
  bytes: Uint8Array<ArrayBuffer>;
  /** Full coverage audit, in memory only. The archive stores `scene.coverage`. */
  audit?: CoverageReport;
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
