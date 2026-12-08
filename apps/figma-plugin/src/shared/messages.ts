import { z } from "zod";
import { nativeNodeSchema, nativeSceneSchema } from "@snowyshot/engine/native";
import { preferencesSchema } from "./preferences";

/**
 * Typed messages between the plugin UI (iframe) and the plugin main thread.
 * Both ends validate every inbound message. Uploaded HTML never reaches this
 * channel: only scenes produced by SnowyEngine and checked by these schemas.
 */

export const jobId = z.string().regex(/^[a-z0-9-]{8,40}$/);

export const importOptionsSchema = z.strictObject({
  colorStyles: z.boolean(),
  textStyles: z.boolean(),
  variables: z.boolean(),
  components: z.boolean(),
  scriptFallback: z.boolean(),
  fontMap: z.record(z.string().max(200), z.string().max(200)),
  closeAfterImport: z.boolean(),
});
export type ImportOptions = z.infer<typeof importOptionsSchema>;

export const maxChunkNodes = 1500;
const maxMessageAsset = 8 * 1024 * 1024;

export const uiMessageSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("ui.ready"),
    /** Build id of the UI bundle; main compares it with its own. */
    build: z.string().max(80).optional(),
  }),
  z.strictObject({ type: z.literal("prefs.save"), prefs: preferencesSchema }),
  z.strictObject({ type: z.literal("fonts.list") }),
  z.strictObject({
    type: z.literal("import.begin"),
    job: jobId,
    scene: nativeSceneSchema,
    options: importOptionsSchema,
    /** Source file name shown in the summary. */
    source: z.string().max(260),
  }),
  z.strictObject({
    type: z.literal("import.nodes"),
    job: jobId,
    offset: z.number().int().nonnegative(),
    nodes: z.array(nativeNodeSchema).min(1).max(maxChunkNodes),
  }),
  z.strictObject({
    type: z.literal("import.asset"),
    job: jobId,
    id: z.number().int().nonnegative(),
    bytes: z.custom<Uint8Array>(
      (value) => value instanceof Uint8Array && value.length <= maxMessageAsset,
      "Expected image bytes within the size limit",
    ),
  }),
  z.strictObject({ type: z.literal("import.commit"), job: jobId }),
  z.strictObject({ type: z.literal("import.cancel"), job: jobId }),
  z.strictObject({
    type: z.literal("import.select"),
    ids: z.array(z.string().max(40)).max(64),
  }),
  z.strictObject({ type: z.literal("notify"), message: z.string().max(200) }),
  z.strictObject({
    type: z.literal("resize"),
    width: z.number().int(),
    height: z.number().int(),
  }),
]);
export type UiMessage = z.infer<typeof uiMessageSchema>;

const stageSchema = z.enum([
  "preparing",
  "fonts",
  "images",
  "layers",
  "styles",
  "finishing",
]);
export type ImportStage = z.infer<typeof stageSchema>;

const summarySchema = z.strictObject({
  frames: z.number().int().nonnegative(),
  layers: z.number().int().nonnegative(),
  texts: z.number().int().nonnegative(),
  images: z.number().int().nonnegative(),
  vectors: z.number().int().nonnegative(),
  rootIds: z.array(z.string().max(40)),
  page: z.string().max(200),
  /** False when the user left the page during import. */
  focused: z.boolean(),
  warnings: z.array(z.string().max(400)).max(200),
  substitutions: z
    .array(
      z.strictObject({
        from: z.string().max(200),
        to: z.string().max(200),
        reason: z.enum(["missing", "mapped", "script", "style"]),
      }),
    )
    .max(200),
  styles: z.strictObject({
    colors: z.number().int().nonnegative(),
    text: z.number().int().nonnegative(),
    variables: z.number().int().nonnegative(),
    components: z.number().int().nonnegative(),
  }),
  /** Counts for the local diagnostics report. No page content. */
  stats: z
    .strictObject({
      fonts: z.strictObject({
        requested: z.number().int().nonnegative(),
        loaded: z.number().int().nonnegative(),
        failed: z.number().int().nonnegative(),
        fallbacks: z.number().int().nonnegative(),
      }),
      standIns: z.number().int().nonnegative(),
      layerFailures: z.number().int().nonnegative(),
      propertyFailures: z.number().int().nonnegative(),
      failedWrites: z
        .array(
          z.strictObject({
            name: z.string().max(60),
            count: z.number().int().nonnegative(),
          }),
        )
        .max(12),
      stageMs: z.strictObject({
        fonts: z.number().nonnegative(),
        images: z.number().nonnegative(),
        layers: z.number().nonnegative(),
        styles: z.number().nonnegative(),
      }),
    })
    .optional(),
});
export type ImportSummary = z.infer<typeof summarySchema>;

const cut = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

/**
 * Trims a summary to the bounds of `summarySchema`. Names that come from the
 * page, such as font families, can be longer than a bound, and a summary that
 * fails validation would otherwise be dropped instead of delivered.
 */
export function clampSummary(summary: ImportSummary): ImportSummary {
  return {
    ...summary,
    page: cut(summary.page, 200),
    rootIds: summary.rootIds.map((id) => cut(id, 40)),
    warnings: summary.warnings.slice(0, 200).map((w) => cut(w, 400)),
    substitutions: summary.substitutions.slice(0, 200).map((s) => ({
      ...s,
      from: cut(s.from, 200),
      to: cut(s.to, 200),
    })),
    stats: summary.stats && {
      ...summary.stats,
      failedWrites: summary.stats.failedWrites
        .slice(0, 12)
        .map((w) => ({ ...w, name: cut(w.name, 60) })),
    },
  };
}

export const mainMessageSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("main.ready"),
    prefs: preferencesSchema,
    /** Build id of the main bundle. */
    build: z.string().max(80).optional(),
    theme: z.enum(["light", "dark"]).optional(),
  }),
  z.strictObject({
    type: z.literal("fonts.list"),
    families: z
      .array(
        z.strictObject({
          family: z.string().max(200),
          styles: z.array(z.string().max(80)).max(64),
        }),
      )
      .max(5000),
  }),
  z.strictObject({
    type: z.literal("import.accepted"),
    job: jobId,
  }),
  z.strictObject({
    type: z.literal("import.progress"),
    job: jobId,
    stage: stageSchema,
    done: z.number().int().nonnegative(),
    total: z.number().int().nonnegative(),
  }),
  z.strictObject({
    type: z.literal("import.done"),
    job: jobId,
    summary: summarySchema,
  }),
  z.strictObject({
    type: z.literal("import.failed"),
    job: jobId,
    message: z.string().max(600),
    detail: z.string().max(2000).optional(),
    /** True when partial output was removed. */
    rolledBack: z.boolean(),
  }),
  z.strictObject({
    type: z.literal("import.cancelled"),
    job: jobId,
    rolledBack: z.boolean(),
  }),
]);
export type MainMessage = z.infer<typeof mainMessageSchema>;
