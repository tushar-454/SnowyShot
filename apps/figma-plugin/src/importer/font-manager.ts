import { fontWeightOf } from "@snowyshot/engine/native";

export interface FontFace {
  family: string;
  style: string;
}

export interface FontRequest {
  family: string;
  style: string;
  weight: number;
  italic: boolean;
  /** Sample of the text that will use this font; drives script fallback. */
  text?: string;
}

export interface FontResolution {
  font: FontFace;
  /** True when the requested family and style are available unchanged. */
  exact: boolean;
  substitution?: {
    from: string;
    to: string;
    reason: "missing" | "mapped" | "script" | "style";
  };
}

export interface FontApi {
  listAvailableFontsAsync(): Promise<{ fontName: FontFace }[]>;
  loadFontAsync(font: FontFace): Promise<void>;
}

const bengali = /[ঀ-৿]/;
// Families known to ship Bengali glyphs. Anything else gets a script fallback.
const bengaliCapable =
  /bengali|bangla|siliguri|baloo da|mukta vaani|noto serif bengali|tiro bangla|atma|galada|lohit|kalpurush|solaimanlipi|nikosh|shonar/i;

const normalize = (value: string) =>
  value.toLowerCase().replace(/[^a-z0-9]/g, "");

export const fallbackFamily = "Inter";

interface Indexed {
  family: string;
  styles: { style: string; weight: number; italic: boolean }[];
}

/**
 * Matches requested fonts against the fonts Figma reports as available.
 * Embedded web fonts are never "available" in Figma, so unmatched families
 * fall back to an installed family while the intended name is reported.
 */
export class FontManager {
  private index = new Map<string, Indexed>();
  private cache = new Map<string, FontResolution>();
  private loaded = new Map<string, Promise<boolean>>();
  private ready = false;

  constructor(
    private readonly api: FontApi,
    private readonly map: Record<string, string> = {},
    private readonly scriptFallback = true,
  ) {}

  async init() {
    if (this.ready) return;
    const fonts = await this.api.listAvailableFontsAsync();
    for (const { fontName } of fonts) {
      const key = normalize(fontName.family);
      let entry = this.index.get(key);
      if (!entry)
        this.index.set(key, (entry = { family: fontName.family, styles: [] }));
      const { weight, italic } = fontWeightOf(fontName.style);
      entry.styles.push({ style: fontName.style, weight, italic });
    }
    this.ready = true;
  }

  /** Families and styles, for the font mapping interface. */
  families() {
    return [...this.index.values()]
      .map((entry) => ({
        family: entry.family,
        styles: entry.styles.map((s) => s.style),
      }))
      .sort((a, b) => a.family.localeCompare(b.family));
  }

  has(family: string) {
    return this.index.has(normalize(family));
  }

  private pickStyle(entry: Indexed, request: FontRequest) {
    const exact = entry.styles.find(
      (s) => normalize(s.style) === normalize(request.style),
    );
    if (exact) return { style: exact.style, exact: true };
    const sameSlant = entry.styles.filter((s) => s.italic === request.italic);
    const pool = sameSlant.length ? sameSlant : entry.styles;
    const best = [...pool].sort(
      (a, b) =>
        Math.abs(a.weight - request.weight) -
        Math.abs(b.weight - request.weight),
    )[0];
    return best ? { style: best.style, exact: false } : undefined;
  }

  resolve(request: FontRequest): FontResolution {
    const key = `${request.family}|${request.style}|${request.weight}|${request.italic}|${
      this.scriptFallback && bengali.test(request.text ?? "") ? "bn" : ""
    }`;
    const cached = this.cache.get(key);
    if (cached) return cached;
    const result = this.compute(request);
    this.cache.set(key, result);
    return result;
  }

  private compute(request: FontRequest): FontResolution {
    const mapped = this.map[request.family.toLowerCase()];
    let family = mapped || request.family;
    let reason: "missing" | "mapped" | "script" | "style" = mapped
      ? "mapped"
      : "missing";

    if (
      this.scriptFallback &&
      !mapped &&
      bengali.test(request.text ?? "") &&
      !bengaliCapable.test(family) &&
      this.has("Noto Sans Bengali")
    ) {
      family = "Noto Sans Bengali";
      reason = "script";
    }

    const entry = this.index.get(normalize(family));
    if (entry) {
      const picked = this.pickStyle(entry, request);
      if (picked) {
        const unchanged =
          family === request.family &&
          picked.exact &&
          reason !== "script" &&
          !mapped;
        return {
          font: { family: entry.family, style: picked.style },
          exact: unchanged,
          substitution: unchanged
            ? undefined
            : {
                from: `${request.family} ${request.style}`,
                to: `${entry.family} ${picked.style}`,
                reason: family === request.family && !mapped ? "style" : reason,
              },
        };
      }
    }
    const inter = this.index.get(normalize(fallbackFamily));
    const picked = inter ? this.pickStyle(inter, request) : undefined;
    const font = {
      family: inter?.family ?? fallbackFamily,
      style: picked?.style ?? "Regular",
    };
    return {
      font,
      exact: false,
      substitution: {
        from: `${request.family} ${request.style}`,
        to: `${font.family} ${font.style}`,
        reason: "missing",
      },
    };
  }

  /** Loads a font once. Resolves false when Figma cannot load it. */
  load(font: FontFace) {
    const key = `${font.family}|${font.style}`;
    let pending = this.loaded.get(key);
    if (!pending) {
      pending = this.api.loadFontAsync(font).then(
        () => true,
        () => false,
      );
      this.loaded.set(key, pending);
    }
    return pending;
  }
}
