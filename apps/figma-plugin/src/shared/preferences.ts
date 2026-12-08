import { z } from "zod";

const viewportIds = [
  "desktop",
  "laptop",
  "tablet",
  "mobile",
  "custom",
] as const;
export type ViewportId = (typeof viewportIds)[number];

export const viewportPresets: Record<
  Exclude<ViewportId, "custom">,
  { label: string; width: number; height: number }
> = {
  desktop: { label: "Desktop", width: 1440, height: 900 },
  laptop: { label: "Laptop", width: 1280, height: 800 },
  tablet: { label: "Tablet", width: 768, height: 1024 },
  mobile: { label: "Mobile", width: 390, height: 844 },
};

export const preferencesSchema = z.strictObject({
  viewport: z.enum(viewportIds),
  customWidth: z.number().int().min(240).max(4096),
  customHeight: z.number().int().min(240).max(4096),
  /** Extra viewports imported next to the primary one. */
  extraViewports: z
    .array(z.enum(["desktop", "laptop", "tablet", "mobile"]))
    .max(3),
  autoImport: z.boolean(),
  autoLayout: z.boolean(),
  colorScheme: z.enum(["light", "dark"]),
  colorStyles: z.boolean(),
  textStyles: z.boolean(),
  variables: z.boolean(),
  components: z.boolean(),
  scriptFallback: z.boolean(),
  closeAfterImport: z.boolean(),
  /** Requested font family (lowercase) -> replacement family. */
  fontMap: z.record(z.string().max(200), z.string().max(200)),
});

export type Preferences = z.infer<typeof preferencesSchema>;

export const defaultPreferences: Preferences = {
  viewport: "desktop",
  customWidth: 1200,
  customHeight: 800,
  extraViewports: [],
  autoImport: true,
  autoLayout: true,
  colorScheme: "light",
  colorStyles: false,
  textStyles: false,
  variables: false,
  components: false,
  scriptFallback: true,
  closeAfterImport: false,
  fontMap: {},
};

/** Parses stored preferences, keeping valid fields and defaulting the rest. */
export function loadPreferences(stored: unknown): Preferences {
  const strict = preferencesSchema.safeParse(stored);
  if (strict.success) return strict.data;
  if (typeof stored !== "object" || stored === null) return defaultPreferences;
  const merged: Record<string, unknown> = { ...defaultPreferences };
  for (const [key, value] of Object.entries(stored)) {
    const field = preferencesSchema.shape[key as keyof Preferences];
    if (field && field.safeParse(value).success) merged[key] = value;
  }
  const result = preferencesSchema.safeParse(merged);
  return result.success ? result.data : defaultPreferences;
}
