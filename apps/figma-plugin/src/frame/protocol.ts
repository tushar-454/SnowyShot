import { z } from "zod";
import { nativeNodeSchema, nativeSceneSchema } from "@snowyshot/engine/native";

/**
 * Messages between the plugin UI and the isolated render frame. The frame
 * runs in an opaque-origin sandbox. Everything it sends back is validated.
 */

export const frameReady = "snowyshot:frame-ready";
export const frameInit = "snowyshot:frame-init";

export interface RunOptions {
  autoLayout: boolean;
  /** Name for the root frame, e.g. "Landing / Desktop 1440". */
  rootName: string;
  fallbackTitle: string;
  scheme: "light" | "dark";
}

export type ParentToFrame =
  | { t: "run"; options: RunOptions }
  | { t: "font"; id: number; bytes?: ArrayBuffer; error?: string };

const mime = z.enum(["image/png", "image/jpeg", "image/gif"]);

const frameResultSchema = z.strictObject({
  t: z.literal("result"),
  scene: nativeSceneSchema,
  nodes: z.array(nativeNodeSchema).max(60_000),
  assets: z
    .array(
      z.strictObject({
        id: z.number().int().nonnegative(),
        mime,
        bytes: z.custom<Uint8Array>((v) => v instanceof Uint8Array),
      }),
    )
    .max(4000),
  report: z.strictObject({
    fullHeight: z.number(),
    fullWidth: z.number(),
    unresolvedImages: z.number(),
    failedFonts: z.array(z.string().max(200)).max(200),
    timedOut: z.boolean(),
  }),
  title: z.string().max(200),
  elements: z.number().int().nonnegative(),
  warnings: z.array(z.string().max(400)).max(200),
});

export const frameMessageSchema = z.discriminatedUnion("t", [
  frameResultSchema,
  z.strictObject({
    t: z.literal("progress"),
    stage: z.string().max(120),
    percent: z.number(),
  }),
  z.strictObject({
    t: z.literal("font"),
    id: z.number().int(),
    name: z.string().max(120),
  }),
  z.strictObject({ t: z.literal("error"), message: z.string().max(600) }),
]);

export type FrameMessage = z.infer<typeof frameMessageSchema>;
export type FrameResult = z.infer<typeof frameResultSchema>;
