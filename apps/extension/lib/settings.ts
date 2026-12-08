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
] as const;
export type Tool = (typeof tools)[number];
export const figmaModes = ["full", "single", "multiple"] as const;
export type FigmaMode = (typeof figmaModes)[number];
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
  const { settings } = await chrome.storage.local.get("settings");
  const parsed = settingsSchema.safeParse({ ...defaults, ...(settings ?? {}) });
  return parsed.success ? parsed.data : defaults;
}

export async function setSettings(settings: Settings) {
  await chrome.storage.local.set({ settings: settingsSchema.parse(settings) });
}
