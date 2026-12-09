import { describe, expect, test } from "vitest";
import {
  blurPattern,
  filters,
  hasColor,
  layerCount,
  length,
  readBlur,
  solidPaint,
} from "../../packages/snowy-engine/src/fidelity";

describe("css value helpers", () => {
  test("counts only top-level background layers", () => {
    expect(layerCount("none")).toBe(1);
    expect(
      layerCount("linear-gradient(120deg, rgb(1, 2, 3), rgb(4, 5, 6))"),
    ).toBe(1);
    expect(
      layerCount(
        'url("a,b.png"), linear-gradient(red, blue), radial-gradient(red, blue)',
      ),
    ).toBe(3);
  });

  test("parses solid colours and drops fully transparent ones", () => {
    expect(solidPaint("rgb(255, 0, 51)")).toMatchObject({
      type: "SOLID",
      opacity: 1,
      color: { r: 1, g: 0, b: 0.2 },
    });
    expect(solidPaint("rgba(0, 0, 0, 0.35)")?.opacity).toBeCloseTo(0.35);
    expect(solidPaint("rgba(0, 0, 0, 0)")).toBeUndefined();
    expect(solidPaint("lab(50 20 20)")).toBeUndefined();
  });

  test("hasColor treats transparent keywords and zero alpha as empty", () => {
    expect(hasColor("transparent")).toBe(false);
    expect(hasColor("rgba(10, 10, 10, 0)")).toBe(false);
    expect(hasColor("rgb(10, 10, 10)")).toBe(true);
  });

  test("filters splits whole functions and only plain blur matches the blur pattern", () => {
    expect(
      filters("blur(3px) drop-shadow(0 2px 4px rgba(0, 0, 0, 0.3))"),
    ).toEqual(["blur(3px)", "drop-shadow(0 2px 4px rgba(0, 0, 0, 0.3))"]);
    expect(filters("none")).toEqual([]);
    expect(blurPattern.test("blur(3px)")).toBe(true);
    expect(blurPattern.test('url("x)blur(3px)")')).toBe(false);
  });

  test("lengths resolve px and percentages against a basis", () => {
    expect(length("12.5px")).toBe(12.5);
    expect(length("50%", 200)).toBe(100);
    expect(length("50%")).toBeUndefined();
    expect(length("auto")).toBeUndefined();
  });

  test("combines fractional Gaussian blur and omits zero-radius effects", () => {
    const read = (filter: string, backdropFilter: string) =>
      readBlur({ filter, backdropFilter } as CSSStyleDeclaration, () => {});
    expect(read("blur(0px) blur() blur(0)", "none")).toEqual([]);
    expect(read("blur(1.5px) blur(2px)", "none")).toEqual([
      { type: "FOREGROUND_BLUR", visible: true, radius: 5 },
    ]);
    expect(read("none", "blur(3px) blur(4px)")).toEqual([
      { type: "BACKGROUND_BLUR", visible: true, radius: 10 },
    ]);
    expect(read("blur(2px)", "blur(3px)")).toEqual([
      { type: "FOREGROUND_BLUR", visible: true, radius: 4 },
    ]);
  });

  test("keeps a single blur approximation for mixed chains and reports the limit", () => {
    const warnings: string[] = [];
    const css = {
      filter: "none",
      backdropFilter: "blur(3px) saturate(1.5) blur(4px)",
    } as CSSStyleDeclaration;
    expect(readBlur(css, (message) => warnings.push(message))).toEqual([
      { type: "BACKGROUND_BLUR", visible: true, radius: 8 },
    ]);
    expect(warnings).toEqual(["Some CSS filter effects may differ in Figma."]);
  });
});
