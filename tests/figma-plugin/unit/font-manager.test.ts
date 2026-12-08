import { describe, expect, it, vi } from "vitest";
import { FontManager } from "../../../apps/figma-plugin/src/importer/font-manager";
import { defaultFonts } from "../mocks/figma";

const api = (fonts = defaultFonts) => ({
  listAvailableFontsAsync: async () => fonts.map((fontName) => ({ fontName })),
  loadFontAsync: async () => undefined,
});
const req = (
  family: string,
  style = "Regular",
  weight = 400,
  extra: object = {},
) => ({ family, style, weight, italic: false, ...extra });
const make = async (map = {}, script = true, fonts = defaultFonts) => {
  const m = new FontManager(api(fonts), map, script);
  await m.init();
  return m;
};

describe("FontManager", () => {
  it("uses an available family and style unchanged", async () => {
    const r = (await make()).resolve(req("Inter", "Bold", 700));
    expect(r).toMatchObject({
      exact: true,
      font: { family: "Inter", style: "Bold" },
    });
    expect(r.substitution).toBeUndefined();
  });
  it("matches families ignoring case and punctuation", async () => {
    expect((await make()).resolve(req("noto-sans")).font.family).toBe(
      "Noto Sans",
    );
  });
  it("falls back to Inter for web fonts Figma does not have and reports the intent", async () => {
    const r = (await make()).resolve(req("Some Brand Font", "Regular"));
    expect(r.exact).toBe(false);
    expect(r.font.family).toBe("Inter");
    expect(r.substitution).toMatchObject({
      from: "Some Brand Font Regular",
      reason: "missing",
    });
  });
  it("picks the nearest weight when the exact style is missing", async () => {
    const r = (await make()).resolve(req("Inter", "Black", 900));
    expect(r.font).toEqual({ family: "Inter", style: "Bold" });
    expect(r.exact).toBe(false);
  });
  it("keeps italics when possible", async () => {
    const r = (await make()).resolve({
      family: "Inter",
      style: "Light Italic",
      weight: 300,
      italic: true,
    });
    expect(r.font.style).toMatch(/Italic/);
  });
  it("applies a user mapping before anything else", async () => {
    const r = (await make({ "some brand font": "Noto Sans" })).resolve(
      req("Some Brand Font", "Bold", 700),
    );
    expect(r.font).toEqual({ family: "Noto Sans", style: "Bold" });
    expect(r.substitution?.reason).toBe("mapped");
  });
  it("uses a Bengali-capable family for Bangla text", async () => {
    const r = (await make()).resolve(
      req("Inter", "Regular", 400, { text: "বাংলা লেখা" }),
    );
    expect(r.font.family).toBe("Noto Sans Bengali");
    expect(r.substitution?.reason).toBe("script");
  });
  it("leaves a Bengali-capable page font alone", async () => {
    const m = await make({}, true, [
      ...defaultFonts,
      { family: "Hind Siliguri", style: "Regular" },
    ]);
    expect(
      m.resolve(req("Hind Siliguri", "Regular", 400, { text: "বাংলা" })).font
        .family,
    ).toBe("Hind Siliguri");
  });
  it("skips script fallback when disabled", async () => {
    expect(
      (await make({}, false)).resolve(
        req("Inter", "Regular", 400, { text: "বাংলা" }),
      ).font.family,
    ).toBe("Inter");
  });
  it("lists families for the mapping UI", async () => {
    const families = (await make()).families().map((f) => f.family);
    expect(families).toEqual(
      expect.arrayContaining(["Inter", "Noto Sans", "Noto Sans Bengali"]),
    );
  });
});

describe("FontManager deadlines and fallback", () => {
  const never = () => new Promise<never>(() => {});
  const policy = { listMs: 1000, loadMs: 1000, concurrency: 2, retries: 1 };
  const fakeApi = (
    overrides: Partial<{
      list: () => Promise<{ fontName: { family: string; style: string } }[]>;
      load: (f: { family: string; style: string }) => Promise<void>;
    }> = {},
  ) => ({
    listAvailableFontsAsync:
      overrides.list ??
      (async () => defaultFonts.map((fontName) => ({ fontName }))),
    loadFontAsync: overrides.load ?? (async () => undefined),
  });
  const withTimers = async (run: () => Promise<void>) => {
    vi.useFakeTimers();
    try {
      await run();
    } finally {
      vi.useRealTimers();
    }
  };

  it("stops waiting for a font list that never arrives and keeps matching", () =>
    withTimers(async () => {
      const m = new FontManager(fakeApi({ list: never }), {}, true, policy);
      const init = m.init();
      await vi.advanceTimersByTimeAsync(1001);
      await init;
      expect(m.listFailure).toBe("timeout");
      // No list: well-known fallbacks are offered and verified by loading.
      expect(
        m.fallbackCandidates(req("Anything")).map((f) => f.family),
      ).toContain("Inter");
    }));

  it("records a rejected font list without throwing", async () => {
    const m = new FontManager(
      fakeApi({
        list: async () => {
          throw new Error("nope");
        },
      }),
      {},
      true,
      policy,
    );
    await m.init();
    expect(m.listFailure).toBe("rejected");
  });

  it("resolves false when a font never settles, after one bounded retry", () =>
    withTimers(async () => {
      const calls: string[] = [];
      const m = new FontManager(
        fakeApi({
          load: (f) => {
            calls.push(f.family);
            return never();
          },
        }),
        {},
        true,
        policy,
      );
      await m.init();
      const pending = m.load({ family: "Inter", style: "Bold" });
      await vi.advanceTimersByTimeAsync(5000);
      expect(await pending).toBe(false);
      expect(calls).toHaveLength(2);
      expect(m.failures.get("Inter|Bold")).toBe("timeout");
    }));

  it("never retries a rejected font", async () => {
    let calls = 0;
    const m = new FontManager(
      fakeApi({
        load: async () => {
          calls++;
          throw new Error("unknown font");
        },
      }),
      {},
      true,
      policy,
    );
    await m.init();
    expect(await m.load({ family: "Nope", style: "Regular" })).toBe(false);
    expect(calls).toBe(1);
    expect(m.failures.get("Nope|Regular")).toBe("rejected");
  });

  it("shares one in-flight request between concurrent callers", async () => {
    let calls = 0;
    const m = new FontManager(
      fakeApi({
        load: async () => {
          calls++;
        },
      }),
      {},
      true,
      policy,
    );
    await m.init();
    const font = { family: "Inter", style: "Regular" };
    const results = await Promise.all([
      m.load(font),
      m.load(font),
      m.load(font),
    ]);
    expect(results).toEqual([true, true, true]);
    expect(calls).toBe(1);
  });

  it("loads with bounded concurrency and reports each font as it settles", async () => {
    let live = 0;
    let peak = 0;
    const m = new FontManager(
      fakeApi({
        load: async () => {
          peak = Math.max(peak, ++live);
          await new Promise((r) => setTimeout(r, 5));
          live--;
        },
      }),
      {},
      true,
      { ...policy, concurrency: 2 },
    );
    await m.init();
    const fonts = defaultFonts.slice(0, 6);
    const seen: number[] = [];
    const result = await m.loadAll(fonts, (done) => seen.push(done));
    expect(peak).toBeLessThanOrEqual(2);
    expect(seen).toEqual([1, 2, 3, 4, 5, 6]);
    expect(result.size).toBe(6);
  });

  it("stops scheduling new loads once stopped", async () => {
    let calls = 0;
    let stop = false;
    const m = new FontManager(
      fakeApi({
        load: async () => {
          calls++;
          stop = true;
        },
      }),
      {},
      true,
      { ...policy, concurrency: 1 },
    );
    await m.init();
    await m.loadAll(
      defaultFonts.slice(0, 5),
      () => undefined,
      () => stop,
    );
    expect(calls).toBe(1);
  });

  it("fails fast after repeated timeouts instead of waiting out every font", () =>
    withTimers(async () => {
      const m = new FontManager(fakeApi({ load: never }), {}, true, {
        ...policy,
        loadMs: 10_000,
      });
      await m.init();
      const all = m.loadAll(defaultFonts.slice(0, 8), () => undefined);
      await vi.advanceTimersByTimeAsync(120_000);
      const out = await all;
      expect([...out.values()].every((ok) => !ok)).toBe(true);
      // Without the breaker 8 fonts x 2 attempts x 10 s would run past 40 s
      // on two lanes; the breaker caps later waits.
      expect(vi.getTimerCount()).toBe(0);
    }));

  it("offers only installed fallbacks, never an assumed one", async () => {
    const m = await make({}, true, [{ family: "Roboto", style: "Regular" }]);
    const candidates = m.fallbackCandidates(req("Brand"));
    expect(candidates.map((c) => c.family)).toEqual(["Roboto"]);
    const resolved = m.resolve(req("Brand"));
    expect(resolved.font.family).toBe("Roboto");
  });

  it("loadFirst returns the first candidate that actually loads", async () => {
    const m = new FontManager(
      fakeApi({
        load: async (f) => {
          if (f.family === "Inter") throw new Error("no");
        },
      }),
      {},
      true,
      policy,
    );
    await m.init();
    const picked = await m.loadFirst(
      [
        { family: "Inter", style: "Regular" },
        { family: "Noto Sans", style: "Regular" },
      ],
      () => false,
    );
    expect(picked).toEqual({ family: "Noto Sans", style: "Regular" });
  });
});
