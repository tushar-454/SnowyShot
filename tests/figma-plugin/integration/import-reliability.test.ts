import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ImportSession,
  type ImportPolicy,
} from "../../../apps/figma-plugin/src/main/import-job";
import type { MainMessage } from "../../../apps/figma-plugin/src/shared/messages";
import { createMockFigma, dump } from "../mocks/figma";
import { options, sampleBundle } from "../helpers";

const job = "job-12345678";
const second = "job-87654321";

const policy: Partial<ImportPolicy> = {
  stallMs: 60_000,
  fontListMs: 5_000,
  fontLoadMs: 4_000,
  vectorMs: 6_000,
};

function setup(mock = {}, overrides: Partial<ImportPolicy> = {}) {
  const figma = createMockFigma(mock);
  const sent: MainMessage[] = [];
  const session = new ImportSession(
    figma.api as unknown as PluginAPI,
    (m) => sent.push(m),
    { ...policy, ...overrides },
  );
  const bundle = sampleBundle({ withImage: true });
  const start = (id = job, b = bundle) => {
    session.begin({
      type: "import.begin",
      job: id,
      scene: b.scene,
      options,
      source: "index.html",
    } as never);
    session.nodes({
      type: "import.nodes",
      job: id,
      offset: 0,
      nodes: b.nodes,
    } as never);
    for (const asset of b.assets)
      session.asset({
        type: "import.asset",
        job: id,
        id: asset.id,
        mime: asset.mime,
        bytes: asset.bytes,
      } as never);
  };
  const of = <T extends MainMessage["type"]>(type: T) =>
    sent.filter((m) => m.type === type) as Extract<MainMessage, { type: T }>[];
  const terminals = () =>
    sent.filter((m) =>
      ["import.done", "import.failed", "import.cancelled"].includes(m.type),
    );
  return { figma, sent, session, bundle, start, of, terminals };
}

const names = (root: unknown) => {
  const out: { name: string; visible: boolean; type: string }[] = [];
  const visit = (n: {
    name?: string;
    visible?: boolean;
    type: string;
    children?: unknown[];
  }) => {
    out.push({ name: n.name ?? "", visible: n.visible ?? true, type: n.type });
    n.children?.forEach((c) => visit(c as never));
  };
  visit(root as never);
  return out;
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("font loading never hangs an import", () => {
  it("falls back to another installed family when a requested font never settles", async () => {
    const t = setup({ hangFonts: ["Inter"] });
    t.start();
    const running = t.session.commit(job);
    await vi.advanceTimersByTimeAsync(30_000);
    await running;
    const done = t.of("import.done")[0];
    expect(done).toBeDefined();
    expect(done?.summary.warnings.join(" ")).toMatch(/font/i);
    expect(done?.summary.substitutions.length).toBeGreaterThan(0);
    const text = names(dump(t.figma.page)).filter((n) => n.type === "TEXT");
    expect(text).toHaveLength(1);
    expect(t.terminals()).toHaveLength(1);
  });

  it("keeps going when every font hangs: text becomes visible stand-ins", async () => {
    const t = setup({ hangFonts: ["Inter", "Noto Sans", "Noto Sans Bengali"] });
    t.start();
    const running = t.session.commit(job);
    await vi.advanceTimersByTimeAsync(60_000);
    await running;
    expect(t.of("import.done")).toHaveLength(1);
    const all = names(dump(t.figma.page));
    const stand = all.filter((n) => n.name.includes("(not imported)"));
    expect(stand.length).toBeGreaterThan(0);
    expect(stand.every((n) => n.visible)).toBe(true);
    expect(t.of("import.done")[0]?.summary.warnings.join(" ")).toMatch(/font/i);
  });

  it("continues when the font list never arrives", async () => {
    const t = setup({ listFonts: "hang" });
    t.start();
    const running = t.session.commit(job);
    await vi.advanceTimersByTimeAsync(30_000);
    await running;
    expect(t.of("import.done")).toHaveLength(1);
  });

  it("continues when the font list rejects", async () => {
    const t = setup({ listFonts: "reject" });
    t.start();
    await t.session.commit(job);
    expect(t.of("import.done")).toHaveLength(1);
  });

  it("treats a font that loads late as a timeout, not a hang", async () => {
    const t = setup({ lateFonts: { Inter: 600_000 } });
    t.start();
    const running = t.session.commit(job);
    await vi.advanceTimersByTimeAsync(30_000);
    await running;
    expect(t.of("import.done")).toHaveLength(1);
  });

  it("reports resolved font counts, never a premature full bar", async () => {
    const t = setup({ hangFonts: ["Inter"] });
    t.start();
    const running = t.session.commit(job);
    await vi.advanceTimersByTimeAsync(30_000);
    await running;
    const fonts = t.of("import.progress").filter((m) => m.stage === "fonts");
    expect(fonts.length).toBeGreaterThan(1);
    // A full fonts bar is only reported once every font has resolved.
    const full = fonts.filter((m) => m.total > 0 && m.done === m.total);
    expect(full.length).toBeGreaterThan(0);
    expect(fonts[0]?.done).toBe(0);
  });
});

describe("cancellation and the stall watchdog", () => {
  it("cancels immediately while a font call is still pending", async () => {
    const t = setup(
      { hangFonts: ["Inter"], existing: [{ x: 0, y: 0, width: 5, height: 5 }] },
      { fontLoadMs: 600_000, fontListMs: 600_000 },
    );
    const baseline = t.figma.page.children.length;
    t.start();
    const running = t.session.commit(job);
    await vi.advanceTimersByTimeAsync(100);
    t.session.cancel(job);
    // No timer advance: the terminal message must already be out.
    expect(t.of("import.cancelled")).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await running;
    expect(t.figma.page.children).toHaveLength(baseline);
    expect(t.terminals()).toHaveLength(1);
  });

  it("ignores a late font result after cancel and mutates nothing", async () => {
    const t = setup(
      { lateFonts: { Inter: 20_000 } },
      { fontLoadMs: 600_000, fontListMs: 600_000 },
    );
    t.start();
    const running = t.session.commit(job);
    await vi.advanceTimersByTimeAsync(1_000);
    t.session.cancel(job);
    const before = JSON.stringify(dump(t.figma.page));
    await vi.advanceTimersByTimeAsync(60_000);
    await running;
    expect(JSON.stringify(dump(t.figma.page))).toBe(before);
    expect(t.terminals()).toHaveLength(1);
    expect(t.of("import.cancelled")).toHaveLength(1);
  });

  it("fails and rolls back when nothing reports progress for the stall limit", async () => {
    const t = setup(
      { hangFonts: ["Inter", "Noto Sans", "Noto Sans Bengali"] },
      { stallMs: 3_000, fontLoadMs: 600_000, fontListMs: 600_000 },
    );
    t.start();
    const running = t.session.commit(job);
    await vi.advanceTimersByTimeAsync(10_000);
    await running;
    const failed = t.of("import.failed");
    expect(failed).toHaveLength(1);
    expect(failed[0]?.message).toMatch(/stopped responding|fonts/i);
    expect(failed[0]?.rolledBack).toBe(true);
    expect(t.figma.page.children).toHaveLength(0);
    expect(t.terminals()).toHaveLength(1);
  });

  it("allows an immediate new import after a cancelled one, without stale events", async () => {
    const t = setup(
      { hangFonts: ["Inter"] },
      { fontLoadMs: 600_000, fontListMs: 600_000 },
    );
    t.start();
    const first = t.session.commit(job);
    await vi.advanceTimersByTimeAsync(100);
    t.session.cancel(job);
    expect(t.of("import.cancelled")).toHaveLength(1);

    // Second import: Inter hangs again, so use a font that works.
    const bundle = sampleBundle({ text: "Second" });
    bundle.nodes = bundle.nodes.map((n) =>
      n.type === "TEXT"
        ? { ...n, font: { ...n.font, family: "Noto Sans" } }
        : n,
    );
    t.start(second, bundle);
    const next = t.session.commit(second);
    await vi.advanceTimersByTimeAsync(5_000);
    await Promise.all([first, next]);
    const doneJobs = t.of("import.done").map((m) => m.job);
    expect(doneJobs).toEqual([second]);
    expect(t.of("import.cancelled").map((m) => m.job)).toEqual([job]);
    // Nothing from the cancelled job arrives after its terminal message.
    const cancelledAt = t.sent.findIndex((m) => m.type === "import.cancelled");
    expect(
      t.sent.slice(cancelledAt + 1).filter((m) => "job" in m && m.job === job),
    ).toEqual([]);
  });

  it("emits exactly one terminal message for duplicate cancel/commit calls", async () => {
    const t = setup();
    t.start();
    await t.session.commit(job);
    t.session.cancel(job);
    await t.session.commit(job);
    t.session.cancel(job);
    expect(t.terminals()).toHaveLength(1);
    expect(t.of("import.done")).toHaveLength(1);
  });

  it("times out a hung vector write and keeps the rest of the design", async () => {
    const t = setup({ hangVectors: true });
    const bundle = sampleBundle();
    bundle.nodes.push({
      type: "VECTOR",
      id: 3,
      parent: 0,
      name: "Icon",
      visible: true,
      opacity: 1,
      blend: "PASS_THROUGH",
      transform: [1, 0, 0, 1, 0, 0],
      width: 20,
      height: 20,
      fills: [],
      strokes: [],
      strokeWeight: 0,
      strokeAlign: "INSIDE",
      effects: [],
      radii: [0, 0, 0, 0],
      network: {
        vertices: [
          { x: 0, y: 0 },
          { x: 20, y: 20 },
        ],
        segments: [
          { start: 0, end: 1, ts: { x: 0, y: 0 }, te: { x: 0, y: 0 } },
        ],
        regions: [],
      },
    } as never);
    bundle.scene = { ...bundle.scene, count: bundle.nodes.length };
    t.start(job, bundle);
    const running = t.session.commit(job);
    await vi.advanceTimersByTimeAsync(30_000);
    await running;
    expect(t.of("import.done")).toHaveLength(1);
    expect(t.of("import.done")[0]?.summary.warnings.join(" ")).toMatch(
      /vector|layer/i,
    );
  });
});

describe("a failed layer never hides its subtree", () => {
  it("keeps children of a frame that could not be created, with a visible stand-in", async () => {
    // Frame index 0 is the root, index 1 is the "Card" containing the text.
    const t = setup({ throwOnCreate: { type: "FRAME", index: 1 } });
    t.start();
    await t.session.commit(job);
    const done = t.of("import.done")[0];
    expect(done?.summary.warnings.join(" ")).toMatch(/could not be created/i);
    const all = names(dump(t.figma.page));
    const stand = all.find((n) => n.name === "Card (not imported)");
    expect(stand?.visible).toBe(true);
    const text = all.find((n) => n.type === "TEXT");
    expect(text?.visible).toBe(true);
  });

  it("removes a half-built failed root instead of leaving it on the page", async () => {
    const t = setup({ throwOnCreate: { type: "FRAME", index: 0 } });
    t.start();
    await t.session.commit(job);
    const page = names(dump(t.figma.page));
    // Only the visible stand-in root and its descendants remain; no orphan.
    expect(page.filter((n) => n.type === "FRAME" && n.name === "").length).toBe(
      0,
    );
    expect(t.terminals()).toHaveLength(1);
  });

  it("tracks a stand-in root so a later failure removes it", async () => {
    const t = setup({
      throwOnCreate: { type: "FRAME", index: 0 },
      existing: [{ x: 0, y: 0, width: 10, height: 10 }],
    });
    (
      t.figma.api.viewport as unknown as { scrollAndZoomIntoView: () => void }
    ).scrollAndZoomIntoView = () => {
      throw new Error("zoom exploded");
    };
    t.start();
    await t.session.commit(job);
    expect(t.of("import.failed")[0]?.rolledBack).toBe(true);
    expect(t.figma.page.children).toHaveLength(1);
  });
});

describe("terminal messages are never silently dropped", () => {
  it("still reports success when a font name exceeds the message bounds", async () => {
    const longFamily = "X".repeat(199);
    const t = setup();
    const bundle = sampleBundle();
    bundle.nodes = bundle.nodes.map((n) =>
      n.type === "TEXT"
        ? { ...n, font: { ...n.font, family: longFamily, style: "Bold" } }
        : n,
    );
    t.start(job, bundle);
    await t.session.commit(job);
    const done = t.of("import.done")[0];
    expect(done).toBeDefined();
    for (const s of done?.summary.substitutions ?? [])
      expect(s.from.length).toBeLessThanOrEqual(200);
  });
});
