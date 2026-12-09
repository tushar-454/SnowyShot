import { expect, test } from "@playwright/test";
import { writeFileSync } from "node:fs";
import {
  buildHarness,
  launch,
  openPage,
  recordClosedShadowRoots,
  runEngine,
  serve,
} from "./engine-harness";
import { sceneSchema } from "../../packages/snowy-engine/src/scene";

/**
 * Fidelity tests drive the real engine, bundled for a page, against a
 * deterministic stress page in real Chromium. No toolbar UI is involved.
 * They check what the engine produced (decoded from the Kiwi bytes) and the
 * coverage audit, not how Figma would paint it: that needs a real Figma.
 */

// Measured coverage on the stress page is 100%. The threshold leaves room for
// font and platform differences but fails on any real class of dropped content.
const coverageFloor = 0.99;

type Node = Record<string, unknown> & {
  type: string;
  name?: string;
  visible?: boolean;
  stackMode?: string;
  fillPaints?: { type: string; visible?: boolean }[];
  effects?: { type: string }[];
  fontName?: { family: string };
  textData?: { characters?: string };
  blendMode?: string;
};

const textOf = (node: Node) => node.textData?.characters ?? node.name ?? "";
type Run = Awaited<ReturnType<typeof runEngine>>;

test.describe("stress page", () => {
  let nodes: Node[];
  let audit: Run["audit"];
  let scene: Run["scene"];
  let absolute: Node[];
  let teardown: () => Promise<void>;

  test.beforeAll(async () => {
    buildHarness();
    const server = await serve();
    const { browser, context } = await launch();
    await recordClosedShadowRoots(context);
    teardown = async () => {
      await browser.close();
      await server.close();
    };
    // A second hostname on the same server is a different origin.
    const cross = `http://localhost:${server.port}`;
    const page = await openPage(
      context,
      `${server.origin}/stress/index.html?cross=${encodeURIComponent(cross)}`,
    );
    const result = await runEngine(page, {});
    nodes = result.document.nodeChanges as unknown as Node[];
    audit = result.audit;
    scene = result.scene;
    if (process.env.SNOWY_DUMP)
      writeFileSync(
        process.env.SNOWY_DUMP,
        JSON.stringify({ scene, audit, nodes }, null, 1),
      );
    const flat = await runEngine(page, { autoLayout: false });
    absolute = flat.document.nodeChanges as unknown as Node[];
  });

  test.afterAll(async () => {
    await teardown?.();
  });

  test("coverage meets the floor and every miss is explained", () => {
    expect(audit).toBeDefined();
    if (!audit) return;
    expect(audit.eligible).toBeGreaterThan(2000);
    expect(audit.ratio).toBeGreaterThanOrEqual(coverageFloor);
    for (const miss of audit.unrepresented)
      expect(miss.reason, miss.selector).toBeTruthy();
    expect(scene.coverage?.ratio).toBeCloseTo(audit.ratio, 3);
    expect(scene.coverage?.eligible).toBe(audit.eligible);
  });

  test("layer geometry matches the browser within tolerance", () => {
    expect(audit?.geometry.compared).toBeGreaterThan(1000);
    const ratio =
      (audit?.geometry.mismatched ?? 0) / (audit?.geometry.compared ?? 1);
    expect(ratio).toBeLessThanOrEqual(0.005);
  });

  test("text: values, placeholders, pseudo content and counters are editable text", () => {
    const text = nodes.filter((n) => n.type === "TEXT").map(textOf);
    for (const expected of [
      "Typed value",
      "Placeholder only",
      "Disabled value",
      "Prefix:",
      "(suffix)",
      "tip!",
      "NEW",
      "Block before",
    ])
      // text-transform is applied, so compare case-insensitively.
      expect(
        text.some((t) => t.toLowerCase().includes(expected.toLowerCase())),
        expected,
      ).toBe(true);
    // CSS counters resolve to their numbers.
    expect(text.some((t) => /^1\. ?$/.test(t))).toBe(true);
    expect(text.some((t) => /^3\. ?$/.test(t))).toBe(true);
    // List markers: bullets become text.
    expect(text.includes("•")).toBe(true);
  });

  test("sensitive fields are masked and never copied in clear text", () => {
    const serialized = JSON.stringify(nodes);
    for (const secret of [
      "hunter2-secret",
      "4111111111111111",
      "987654",
      "hidden-secret",
    ])
      expect(serialized, secret).not.toContain(secret);
    const masked = nodes.filter(
      (n) => n.type === "TEXT" && /^•{4,}$/.test(textOf(n)),
    );
    // password, card number and one-time code
    expect(masked.length).toBeGreaterThanOrEqual(3);
    expect(scene.warnings.join("\n")).toMatch(/sensitive field/);
  });

  test("fonts and scripts: Bengali, RTL and emoji text keep font names", () => {
    const text = nodes.filter((n) => n.type === "TEXT");
    const bengali = text.find((n) => /[ঀ-৿]/.test(textOf(n)));
    expect(bengali?.fontName?.family).toBeTruthy();
    expect(text.some((n) => /[؀-ۿ]/.test(textOf(n)))).toBe(true);
    expect(text.some((n) => /[֐-׿]/.test(textOf(n)))).toBe(true);
    expect(text.some((n) => /\p{Extended_Pictographic}/u.test(textOf(n)))).toBe(
      true,
    );
    expect(scene.fonts.length).toBeGreaterThan(0);
  });

  test("images: plain, lazy and data-src become image fills", () => {
    const hasImage = (n: Node) =>
      n.fillPaints?.some((paint) => paint.type === "IMAGE");
    for (const id of [
      "img#im-plain",
      "img#im-cover",
      "img#im-contain",
      "img#im-pos",
      "img#im-none",
      "img#lazy-1",
      "img#lazy-2",
      "img#im-datasrc",
    ])
      expect(
        nodes.find((n) => n.name === id && hasImage(n)),
        id,
      ).toBeDefined();
    expect(nodes.filter(hasImage).length).toBeGreaterThan(15);
  });

  test("vectors stay vector and complex SVG falls back to an image", () => {
    expect(
      nodes.filter((n) => n.type === "VECTOR").length,
    ).toBeGreaterThanOrEqual(8);
    const sprite = nodes.find((n) => n.name === "svg#sv-use");
    expect(sprite).toBeDefined();
    expect(sprite?.fillPaints?.some((paint) => paint.type === "IMAGE")).toBe(
      true,
    );
  });

  test("auto layout appears for flex rows and is absent when disabled", () => {
    // The page wrapper frame itself always stacks its children.
    const stacked = (list: Node[]) =>
      list.filter(
        (n) =>
          n.name !== scene.title &&
          (n.stackMode === "HORIZONTAL" || n.stackMode === "VERTICAL"),
      ).length;
    expect(stacked(nodes)).toBeGreaterThan(5);
    expect(stacked(absolute)).toBe(0);
  });

  test("effects: shadows, blurs and blend modes are native", () => {
    const types = new Set(
      nodes.flatMap((n) => (n.effects ?? []).map((e) => e.type)),
    );
    expect(types.has("DROP_SHADOW")).toBe(true);
    expect(types.has("INNER_SHADOW")).toBe(true);
    expect([...types].some((t) => t.endsWith("_BLUR"))).toBe(true);
    expect(
      nodes.some(
        (n) =>
          n.blendMode &&
          n.blendMode !== "PASS_THROUGH" &&
          n.blendMode !== "NORMAL",
      ),
    ).toBe(true);
  });

  test("hidden content: opacity 0 is a hidden layer, visible children of hidden parents stay", () => {
    const reveal = nodes.find((n) => n.name === "div#reveal-0");
    expect(reveal, "div#reveal-0").toBeDefined();
    expect(reveal?.visible).toBe(false);
    const child = nodes.find(
      (n) =>
        n.type === "TEXT" &&
        textOf(n).includes("Visible child of hidden parent"),
    );
    expect(child, "visible child").toBeDefined();
    expect(child?.visible).not.toBe(false);
    const hidden = nodes.find(
      (n) => n.type === "TEXT" && textOf(n) === "Hidden text",
    );
    if (hidden) expect(hidden.visible).toBe(false);
    expect(nodes.some((n) => textOf(n).includes("display none"))).toBe(false);
    expect(scene.warnings.join("\n")).toMatch(/opacity 0/);
  });

  test("shadow DOM and iframes: content is captured or labelled", () => {
    const text = nodes.filter((n) => n.type === "TEXT").map(textOf);
    for (const expected of [
      "Shadow paragraph text",
      "shadow tag",
      "Slotted light DOM",
      "Closed shadow text",
      "frame pill",
    ])
      expect(
        text.some((t) => t.includes(expected)),
        expected,
      ).toBe(true);
    const labelled = nodes.filter((n) =>
      n.name?.startsWith("iframe (cross-origin)"),
    );
    // sandboxed srcdoc, data: URL and the other hostname
    expect(labelled.length).toBeGreaterThanOrEqual(3);
    expect(scene.warnings.join("\n")).toMatch(/cross-origin/);
  });

  test("raster fallbacks exist for effects Figma cannot express", () => {
    expect(audit?.categories.raster).toBeGreaterThan(5);
    expect(scene.warnings.join("\n")).toMatch(/drawn as an image/);
  });

  test("nothing is silently dropped: misses are summarized in warnings", () => {
    if (audit?.unrepresented.length)
      expect(scene.warnings.join("\n")).toMatch(/could not be converted/);
    expect(scene.warnings.length).toBeLessThan(150);
  });

  test("archive stays backward compatible: coverage is optional in the scene", () => {
    const legacy: Record<string, unknown> = { ...scene };
    delete legacy.coverage;
    expect(sceneSchema.safeParse(legacy).success).toBe(true);
  });
});

test("a 10k+ element page converts without freezing the page", async () => {
  buildHarness();
  const server = await serve();
  const { browser, context } = await launch();
  try {
    const page = await openPage(context, `${server.origin}/stress/frame.html`);
    await page.evaluate(() => {
      const root = document.createElement("div");
      root.id = "big";
      root.style.cssText = "width:1000px;font:13px sans-serif;";
      const rows: string[] = [];
      for (let i = 0; i < 2000; i++)
        rows.push(
          `<div style="display:flex;gap:4px;padding:2px;border-bottom:1px solid #eee"><span style="width:60px">#${i}</span><b>Row ${i}</b><i style="color:#c00">value ${i % 7}</i><span style="margin-left:auto;background:#e0f2fe;border-radius:4px;padding:0 4px">tag</span></div>`,
        );
      root.innerHTML = rows.join("");
      document.body.append(root);
    });
    const started = Date.now();
    const result = await runEngine(page, { selector: "#big", audit: true });
    const wall = Date.now() - started;
    const elements = result.scene.counts.elements;
    expect(elements).toBeGreaterThan(10_000);
    expect(result.audit?.ratio).toBeGreaterThanOrEqual(coverageFloor);
    console.log(
      JSON.stringify({
        perf: "synthetic",
        elements,
        layers: result.scene.counts.layers,
        wallMs: wall,
        engineMs: result.scene.durationMs,
        auditMs: result.audit?.durationMs,
        bytes: result.bytes.length,
        stages: result.stages.map((s) => `${s.stage}@${Math.round(s.at)}`),
      }),
    );
    // Generous: guards against accidental quadratic behaviour, not machine speed.
    expect(wall).toBeLessThan(90_000);
  } finally {
    await browser.close();
    await server.close();
  }
});
