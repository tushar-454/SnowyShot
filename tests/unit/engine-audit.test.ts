import { describe, expect, test } from "vitest";
import {
  absoluteBoxes,
  buildReport,
  compareGeometry,
  compareTrace,
  coverageWarnings,
  isClippedAway,
  summarize,
  type AuditRecord,
  type ResolvedEntry,
} from "../../packages/snowy-engine/src/audit";
import { sceneSchema } from "../../packages/snowy-engine/src/scene";

const record = (over: Partial<AuditRecord>): AuditRecord => ({
  kind: "element",
  selector: "div#a",
  tag: "div",
  group: "page",
  representation: "native",
  ...over,
});

describe("coverage report builder", () => {
  test("counts categories, groups and unrepresented items", () => {
    const report = buildReport([
      record({ representation: "native" }),
      record({ kind: "text", representation: "text" }),
      record({ kind: "pseudo", representation: "synthetic" }),
      record({ representation: "raster" }),
      record({
        selector: "div#lost",
        group: "s-x",
        representation: "none",
        reason: "no layer produced",
      }),
    ]);
    expect(report.eligible).toBe(5);
    expect(report.represented).toBe(4);
    expect(report.ratio).toBeCloseTo(0.8);
    expect(report.categories).toMatchObject({
      native: 1,
      text: 1,
      synthetic: 1,
      raster: 1,
      none: 1,
    });
    expect(report.byGroup["s-x"]).toEqual({ eligible: 1, unrepresented: 1 });
    expect(report.unrepresented.map((item) => item.selector)).toEqual([
      "div#lost",
    ]);
  });

  test("hidden items are reported separately and never count as missing", () => {
    const report = buildReport([
      record({ invisible: true, representation: "hidden" }),
      record({ invisible: true, representation: "none" }),
      record({}),
    ]);
    expect(report.eligible).toBe(1);
    expect(report.hiddenLayers).toBe(1);
    expect(report.hiddenSkipped).toBe(1);
    expect(report.ratio).toBe(1);
  });

  test("an empty page is fully covered", () => {
    expect(buildReport([]).ratio).toBe(1);
  });

  test("bounds the itemized list but keeps exact counts", () => {
    const records = Array.from({ length: 2500 }, (_, i) =>
      record({ selector: `div#${i}`, representation: "none" }),
    );
    const report = buildReport(records);
    expect(report.categories.none).toBe(2500);
    expect(report.unrepresented.length).toBe(2000);
  });

  test("summary is schema-valid, bounded and warnings name the top reasons", () => {
    const report = buildReport([
      ...Array.from({ length: 40 }, (_, i) =>
        record({
          selector: `div#${"x".repeat(400)}${i}`,
          representation: "none",
          reason: i % 2 ? "pseudo-element not converted" : "no layer produced",
        }),
      ),
      record({}),
    ]);
    const summary = summarize(report);
    expect(summary.unrepresented.length).toBeLessThanOrEqual(25);
    expect(summary.unrepresented[0]?.selector.length).toBeLessThanOrEqual(200);
    const scene = sceneSchema.parse({
      title: "t",
      created: new Date().toISOString(),
      frames: [{ name: "f", width: 1, height: 1, x: 0, y: 0 }],
      fonts: [],
      warnings: [],
      counts: { elements: 1, layers: 1, assets: 0, assetBytes: 0 },
      durationMs: 1,
      coverage: summary,
    });
    expect(scene.coverage?.eligible).toBe(41);
    const warnings = coverageWarnings(report);
    expect(warnings[0]).toMatch(/^40 element\(s\) could not be converted/);
    expect(warnings[0]).toContain("no layer produced (20)");
  });
});

describe("geometry comparison", () => {
  const box = { x: 10, y: 10, width: 100, height: 40 };
  test("accepts differences within tolerance and reports larger ones", () => {
    expect(compareGeometry(box, { ...box, x: 11, height: 41 }).exceeds).toBe(
      false,
    );
    expect(compareGeometry(box, { ...box, x: 10, y: 13 })).toMatchObject({
      dy: 3,
      exceeds: true,
    });
    expect(compareGeometry(box, { ...box, width: 97 }, 4).exceeds).toBe(false);
  });

  test("absolute boxes sum parent translations and flag transformed branches", () => {
    const m = (x: number, y: number) => ({
      m00: 1,
      m01: 0,
      m02: x,
      m10: 0,
      m11: 1,
      m12: y,
    });
    const layers = new Map([
      [1, { transform: m(0, 0), size: { x: 500, y: 500 } }],
      [2, { parent: 1, transform: m(10, 20), size: { x: 100, y: 100 } }],
      [3, { parent: 2, transform: m(5, 5), size: { x: 10, y: 10 } }],
      [
        4,
        {
          parent: 1,
          transform: {
            m00: 0.7,
            m01: 0.7,
            m02: 0,
            m10: -0.7,
            m11: 0.7,
            m12: 0,
          },
          size: { x: 10, y: 10 },
        },
      ],
      [5, { parent: 4, transform: m(1, 1), size: { x: 1, y: 1 } }],
    ]);
    const boxes = absoluteBoxes(layers, new Set());
    expect(boxes.get(3)).toMatchObject({ x: 15, y: 25, transformed: false });
    expect(boxes.get(5)?.transformed).toBe(true);
  });

  test("compares each layer against the browser box relative to its scope root", () => {
    const m = (x: number, y: number) => ({
      m00: 1,
      m01: 0,
      m02: x,
      m10: 0,
      m11: 1,
      m12: y,
    });
    const layers = new Map([
      [1, { transform: m(0, 0), size: { x: 300, y: 300 } }],
      [2, { parent: 1, transform: m(20, 30), size: { x: 50, y: 20 } }],
      [3, { parent: 1, transform: m(20, 60), size: { x: 50, y: 20 } }],
    ]);
    const entry = (
      guid: number,
      x: number,
      y: number,
      extra: Partial<ResolvedEntry> = {},
    ): ResolvedEntry => ({
      guid,
      kind: "frame",
      tag: "div",
      rect: { x, y, width: 50, height: 20 },
      scope: 0,
      root: guid === 1,
      selector: () => `div#${guid}`,
      exempt: false,
      ...extra,
    });
    const result = compareTrace(
      [
        entry(1, 100, 200, {
          rect: { x: 100, y: 200, width: 300, height: 300 },
        }),
        entry(2, 120, 230),
        entry(3, 120, 270), // browser is 10px lower than the produced layer
      ],
      layers,
    );
    expect(result.compared).toBe(2);
    expect(result.mismatches.map((item) => item.selector)).toEqual(["div#3"]);
    expect(result.mismatches[0]?.dy).toBe(-10);
    const exempt = compareTrace(
      [
        entry(1, 100, 200, {
          rect: { x: 100, y: 200, width: 300, height: 300 },
        }),
        entry(3, 120, 270, { exempt: true }),
      ],
      layers,
    );
    expect(exempt.compared).toBe(0);
  });
});

describe("visually hidden content", () => {
  const css = (over: Record<string, string>) =>
    ({
      position: "absolute",
      clip: "auto",
      clipPath: "none",
      ...over,
    }) as CSSStyleDeclaration;

  test("recognizes the sr-only clipping idioms", () => {
    expect(isClippedAway(css({ clip: "rect(0px, 0px, 0px, 0px)" }))).toBe(true);
    expect(isClippedAway(css({ clipPath: "inset(50%)" }))).toBe(true);
    expect(isClippedAway(css({ clipPath: "inset(100%)" }))).toBe(true);
  });

  test("does not hide ordinary or in-flow boxes", () => {
    expect(isClippedAway(css({}))).toBe(false);
    expect(isClippedAway(css({ clipPath: "inset(10px)" }))).toBe(false);
    expect(
      isClippedAway(
        css({ position: "static", clip: "rect(0px, 0px, 0px, 0px)" }),
      ),
    ).toBe(false);
  });
});
