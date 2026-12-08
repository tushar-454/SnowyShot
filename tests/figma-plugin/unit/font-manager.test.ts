import { describe, expect, it } from "vitest";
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
