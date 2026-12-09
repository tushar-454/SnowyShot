import { extensionApi } from "./extension-api";
import { z } from "zod";

export const tools = [
  "Figma",
  "Inspect",
  "Measure",
  "Assets",
  "Typography",
  "Color",
  "Contrast",
  "Responsive",
  "Screenshot",
  "Media",
  "Settings",
  "Font",
] as const;
export type Tool = (typeof tools)[number];
/** Tools that sit on the floating bar and can be switched off from the menu. */
export const toggleableTools = [
  "Responsive",
  "Assets",
  "Font",
  "Measure",
  "Screenshot",
] as const satisfies readonly Tool[];
/** Tools that live in the more-tools menu below the separator. */
export const extraTools = [
  "Inspect",
  "Typography",
  "Color",
  "Contrast",
  "Media",
] as const satisfies readonly Tool[];
export const toolLabels: Record<Tool, string> = {
  Figma: "Capture to Figma",
  Inspect: "Inspect CSS",
  Measure: "Measure",
  Assets: "Asset Grabber",
  Typography: "Typography",
  Color: "Color picker",
  Contrast: "Contrast",
  Responsive: "Responsive",
  Screenshot: "Screenshot",
  Media: "Media",
  Settings: "Settings",
  Font: "Font Inspect",
};
const figmaModes = ["full", "single", "multiple"] as const;
export const colorFormats = ["HEX", "RGB", "RGBA", "HSL", "HSLA"] as const;

export const settingsSchema = z.strictObject({
  version: z.literal(1),
  theme: z.enum(["system", "dark", "light"]),
  hidden: z.array(z.enum(tools)).max(tools.length),
  autoLayout: z.boolean(),
  history: z.boolean(),
  retention: z.number().int().min(1).max(100),
  format: z.enum(["png", "jpeg", "webp"]),
  screenshotOutput: z.enum(["download", "copy", "preview"]).default("preview"),
  colorFormat: z.enum(colorFormats).default("HEX"),
  /** Kept so saved backups still validate; the floating bar no longer reads it. */
  figmaMode: z.enum([...figmaModes, "last"]).default("full"),
  quality: z.number().int().min(10).max(100),
  highResolution: z.boolean(),
  localAssets: z.boolean(),
  shortcut: z.string().regex(/^[A-Z]$/),
});
export type Settings = z.infer<typeof settingsSchema>;
export const defaults: Settings = {
  version: 1,
  theme: "system",
  hidden: [],
  autoLayout: true,
  history: false,
  retention: 20,
  format: "png",
  screenshotOutput: "preview",
  colorFormat: "HEX",
  figmaMode: "full",
  quality: 90,
  highResolution: true,
  localAssets: true,
  shortcut: "E",
};

export async function getSettings() {
  const { settings } = await extensionApi.storage.local.get("settings");
  const parsed = settingsSchema.safeParse({ ...defaults, ...(settings ?? {}) });
  return parsed.success ? parsed.data : defaults;
}

export async function setSettings(settings: Settings) {
  await extensionApi.storage.local.set({
    settings: settingsSchema.parse(settings),
  });
}
