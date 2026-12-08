import { fontWeightOf } from "@snowyshot/engine/native";
import { pool, settleWithin } from "../shared/async";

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

const fallbackFamily = "Inter";

/**
 * Families tried, in order, when the requested font cannot be loaded. None is
 * assumed to exist: each is checked against Figma's font list and must load.
 */
const fallbackFamilies = [
  "Inter",
  "Roboto",
  "Noto Sans",
  "Arial",
  "Helvetica",
  "Liberation Sans",
  "DejaVu Sans",
  "Open Sans",
];

export interface FontPolicy {
  /** Wait for `listAvailableFontsAsync`. */
  listMs: number;
  /** Wait for one `loadFontAsync` call. */
  loadMs: number;
  /** Concurrent `loadFontAsync` calls. */
  concurrency: number;
  /** Extra attempts after a timeout. Rejections are never retried. */
  retries: number;
}

const defaultFontPolicy: FontPolicy = {
  listMs: 15_000,
  loadMs: 12_000,
  concurrency: 4,
  retries: 1,
};

/** After this many timeouts Figma is treated as unresponsive for fonts. */
const timeoutBreaker = 3;
const breakerLoadMs = 3_000;

export type FontFailure = "timeout" | "rejected";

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
  private timeouts = 0;
  /** Why each font that did not load failed. */
  readonly failures = new Map<string, FontFailure>();
  /** Set when Figma's font list could not be read. */
  listFailure: FontFailure | undefined;
  readonly policy: FontPolicy;

  constructor(
    private readonly api: FontApi,
    private readonly map: Record<string, string> = {},
    private readonly scriptFallback = true,
    policy: Partial<FontPolicy> = {},
  ) {
    this.policy = { ...defaultFontPolicy, ...policy };
  }

  /**
   * Reads Figma's font list within a deadline. A failed or slow list is not
   * fatal: matching then falls back to fonts that are tried and loaded one by one.
   */
  async init() {
    if (this.ready) return;
    this.ready = true;
    const listed = await settleWithin(
      this.api.listAvailableFontsAsync(),
      this.policy.listMs,
    );
    if (!listed.ok) {
      this.listFailure = listed.reason;
      return;
    }
    for (const { fontName } of listed.value) {
      const key = normalize(fontName.family);
      let entry = this.index.get(key);
      if (!entry)
        this.index.set(key, (entry = { family: fontName.family, styles: [] }));
      const { weight, italic } = fontWeightOf(fontName.style);
      entry.styles.push({ style: fontName.style, weight, italic });
    }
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
    const styles = sameSlant.length ? sameSlant : entry.styles;
    const best = [...styles].sort(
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
    const [first] = this.fallbackCandidates(request);
    const font = first ?? { family: fallbackFamily, style: "Regular" };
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

  /**
   * Installed fallback fonts for a request, best first. Only families that
   * Figma lists are offered. If the list is unavailable, well-known names are
   * offered untested; `load` decides whether they work.
   */
  fallbackCandidates(request: FontRequest): FontFace[] {
    const out: FontFace[] = [];
    const add = (font: FontFace | undefined) => {
      if (font && !out.some((f) => sameFont(f, font))) out.push(font);
    };
    const fromEntry = (entry: Indexed | undefined) => {
      const picked = entry ? this.pickStyle(entry, request) : undefined;
      if (entry && picked) add({ family: entry.family, style: picked.style });
    };
    if (this.index.size) {
      for (const family of fallbackFamilies)
        fromEntry(this.index.get(normalize(family)));
      // Any installed family with a Regular style is still better than nothing.
      let extra = 0;
      for (const entry of this.index.values()) {
        if (extra >= 4) break;
        if (entry.styles.some((s) => normalize(s.style) === "regular")) {
          fromEntry(entry);
          extra++;
        }
      }
    } else {
      for (const family of fallbackFamilies.slice(0, 4))
        add({ family, style: "Regular" });
    }
    return out;
  }

  /**
   * Loads a font once per manager. Resolves false (never rejects, never hangs)
   * when Figma rejects it or does not answer within the deadline. Concurrent
   * callers share one in-flight request; the outcome is cached either way.
   */
  load(font: FontFace) {
    const key = `${font.family}|${font.style}`;
    let pending = this.loaded.get(key);
    if (!pending) {
      pending = this.attempt(font, key);
      this.loaded.set(key, pending);
    }
    return pending;
  }

  private async attempt(font: FontFace, key: string) {
    let attempts = 0;
    for (;;) {
      attempts++;
      const broken = this.timeouts >= timeoutBreaker;
      const wait = broken
        ? Math.min(this.policy.loadMs, breakerLoadMs)
        : this.policy.loadMs;
      const result = await settleWithin(this.api.loadFontAsync(font), wait);
      if (result.ok) return true;
      if (result.reason === "rejected") {
        this.failures.set(key, "rejected");
        return false;
      }
      this.timeouts++;
      if (attempts > this.policy.retries || this.timeouts >= timeoutBreaker) {
        this.failures.set(key, "timeout");
        return false;
      }
    }
  }

  /** Loads many fonts with bounded concurrency, reporting each as it settles. */
  async loadAll(
    fonts: readonly FontFace[],
    onSettled: (settled: number, total: number) => void,
    stop: () => boolean = () => false,
  ) {
    const results = new Map<string, boolean>();
    let settled = 0;
    await pool(
      fonts,
      this.policy.concurrency,
      async (font) => {
        results.set(`${font.family}|${font.style}`, await this.load(font));
        onSettled(++settled, fonts.length);
      },
      stop,
    );
    return results;
  }

  /** First font in `candidates` that loads, tried one at a time. */
  async loadFirst(candidates: readonly FontFace[], stop: () => boolean) {
    for (const font of candidates) {
      if (stop()) return undefined;
      if (await this.load(font)) return font;
    }
    return undefined;
  }
}

const sameFont = (a: FontFace, b: FontFace) =>
  a.family === b.family && a.style === b.style;
