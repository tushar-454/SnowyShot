import { beforeEach, describe, expect, it } from "vitest";
import { ImportSession } from "../../../apps/figma-plugin/src/main/import-job";
import type { MainMessage } from "../../../apps/figma-plugin/src/shared/messages";
import { createMockFigma, dump, type MockNode } from "../mocks/figma";
import { options, sampleBundle } from "../helpers";

const job = "job-12345678";

function setup(mock = {}) {
  const figma = createMockFigma(mock);
  const sent: MainMessage[] = [];
  const session = new ImportSession(figma.api as unknown as PluginAPI, (m) =>
    sent.push(m),
  );
  const bundle = sampleBundle({ withImage: true });
  const begin = (id = job, overrides: Record<string, unknown> = {}) =>
    session.begin({
      type: "import.begin",
      job: id,
      scene: bundle.scene,
      options,
      ...overrides,
    } as never);
  const stream = () => {
    session.nodes({
      type: "import.nodes",
      job,
      offset: 0,
      nodes: bundle.nodes,
    } as never);
    for (const asset of bundle.assets)
      session.asset({
        type: "import.asset",
        job,
        id: asset.id,
        mime: asset.mime,
        bytes: asset.bytes,
      } as never);
  };
  const last = <T extends MainMessage["type"]>(type: T) =>
    sent.filter((m) => m.type === type).at(-1) as
      Extract<MainMessage, { type: T }> | undefined;
  return { figma, sent, session, bundle, begin, stream, last };
}

const kinds = (root: unknown) => {
  const out: string[] = [];
  const visit = (n: { type: string; children?: unknown[] }) => (
    out.push(n.type),
    n.children?.forEach((c) => visit(c as never))
  );
  visit(root as never);
  return out;
};

describe("ImportSession", () => {
  beforeEach(() => void 0);

  it("imports a streamed scene as native layers, selects and zooms", async () => {
    const t = setup();
    t.begin();
    expect(t.last("import.accepted")?.job).toBe(job);
    t.stream();
    await t.session.commit(job);
    const done = t.last("import.done");
    expect(done?.summary).toMatchObject({ frames: 2, texts: 1, images: 1 });
    const page = dump(t.figma.page) as {
      children: {
        type: string;
        name: string;
        fills: { type: string }[];
        children: unknown[];
      }[];
    };
    expect(page.children).toHaveLength(1);
    expect(page.children[0]).toMatchObject({
      type: "FRAME",
      name: "Page / Desktop 1440",
    });
    expect(kinds(page)).toEqual(
      expect.arrayContaining(["FRAME", "TEXT", "RECTANGLE"]),
    );
    expect(t.figma.log.some((l) => l.startsWith("zoom"))).toBe(true);
  });

  it("places new content beside existing content without touching it", async () => {
    const t = setup({ existing: [{ x: 0, y: 0, width: 600, height: 400 }] });
    const before = JSON.stringify(dump(t.figma.page.children[0]!));
    t.begin();
    t.stream();
    await t.session.commit(job);
    expect(t.figma.page.children).toHaveLength(2);
    expect(JSON.stringify(dump(t.figma.page.children[0]!))).toBe(before);
    expect(t.figma.page.children[1]!.x).toBeGreaterThanOrEqual(600);
  });

  it("imports into the page that was current when the import started", async () => {
    const t = setup();
    t.begin();
    t.stream();
    const original = t.figma.page;
    await t.session.commit(job);
    expect(original.children).toHaveLength(1);
  });

  it("rejects out-of-order chunks and leaves the page untouched", async () => {
    const t = setup();
    t.begin();
    t.session.nodes({
      type: "import.nodes",
      job,
      offset: 2,
      nodes: t.bundle.nodes.slice(2),
    } as never);
    expect(t.last("import.failed")?.message).toMatch(/out of order/i);
    await t.session.commit(job);
    expect(t.figma.page.children).toHaveLength(0);
  });

  it("rejects more nodes than declared", () => {
    const t = setup();
    t.begin();
    t.session.nodes({
      type: "import.nodes",
      job,
      offset: 0,
      nodes: [...t.bundle.nodes, ...t.bundle.nodes],
    } as never);
    expect(t.last("import.failed")).toBeDefined();
  });

  it("rejects an asset whose size differs from its declaration", () => {
    const t = setup();
    t.begin();
    t.session.asset({
      type: "import.asset",
      job,
      id: 0,
      mime: "image/png",
      bytes: new Uint8Array(3),
    } as never);
    expect(t.last("import.failed")?.message).toMatch(/did not match/i);
  });

  it("ignores messages for unknown or stale jobs", async () => {
    const t = setup();
    t.begin();
    t.session.nodes({
      type: "import.nodes",
      job: "other-job-1",
      offset: 0,
      nodes: t.bundle.nodes,
    } as never);
    await t.session.commit("other-job-1");
    t.session.cancel("other-job-1");
    expect(t.sent.filter((m) => m.type !== "import.accepted")).toEqual([]);
    expect(t.figma.page.children).toHaveLength(0);
  });

  it("refuses to commit incomplete data", async () => {
    const t = setup();
    t.begin();
    t.session.nodes({
      type: "import.nodes",
      job,
      offset: 0,
      nodes: t.bundle.nodes,
    } as never);
    await t.session.commit(job); // image asset never arrived
    expect(t.last("import.failed")).toBeDefined();
    expect(t.figma.page.children).toHaveLength(0);
  });

  it("rejects a structurally invalid tree", async () => {
    const t = setup();
    t.begin();
    const broken = structuredClone(t.bundle.nodes);
    broken[2]!.parent = 99;
    t.session.nodes({
      type: "import.nodes",
      job,
      offset: 0,
      nodes: broken,
    } as never);
    for (const a of t.bundle.assets)
      t.session.asset({
        type: "import.asset",
        job,
        id: a.id,
        mime: a.mime,
        bytes: a.bytes,
      } as never);
    await t.session.commit(job);
    expect(t.last("import.failed")?.rolledBack).toBe(true);
    expect(t.figma.page.children).toHaveLength(0);
  });

  it("cancels before commit with nothing created", () => {
    const t = setup();
    t.begin();
    t.stream();
    t.session.cancel(job);
    expect(t.last("import.cancelled")).toMatchObject({
      job,
      rolledBack: false,
    });
    expect(t.figma.page.children).toHaveLength(0);
  });

  it("rolls back every created layer when cancelled mid-import", async () => {
    const t = setup({
      existing: [{ x: 0, y: 0, width: 10, height: 10 }],
      gate: "vectors",
    });
    const baseline = t.figma.page.children.length;
    const bundle = sampleBundle();
    // Add a vector so the gate holds the import after layers exist.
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
    t.session.begin({
      type: "import.begin",
      job,
      scene: bundle.scene,
      options,
    } as never);
    t.session.nodes({
      type: "import.nodes",
      job,
      offset: 0,
      nodes: bundle.nodes,
    } as never);
    const running = t.session.commit(job);
    await new Promise((r) => setTimeout(r, 50));
    expect(t.figma.page.children.length).toBeGreaterThan(baseline);
    t.session.cancel(job);
    t.figma.release();
    await running;
    expect(t.last("import.cancelled")).toMatchObject({ rolledBack: true });
    expect(t.figma.page.children).toHaveLength(baseline);
    expect(t.figma.log.filter((l) => l.startsWith("zoom"))).toEqual([]);
  });

  it("tolerates one layer failing: warns, keeps indices aligned, keeps a visible stand-in", async () => {
    const t = setup({ existing: [{ x: 0, y: 0, width: 10, height: 10 }] });
    const original = t.figma.api.createText;
    (t.figma.api as { createText: () => MockNode }).createText = () => {
      throw new Error("boom from Figma");
    };
    t.begin();
    t.stream();
    await t.session.commit(job);
    const done = t.last("import.done");
    expect(done?.summary.warnings.join(" ")).toMatch(/could not be created/i);
    const stand = JSON.stringify(dump(t.figma.page));
    expect(stand).toContain("(not imported)");
    (t.figma.api as { createText: () => MockNode }).createText = original;
  });

  it("rolls back everything when a step outside a single layer throws", async () => {
    const t = setup({ existing: [{ x: 0, y: 0, width: 10, height: 10 }] });
    (
      t.figma.api.viewport as unknown as { scrollAndZoomIntoView: () => void }
    ).scrollAndZoomIntoView = () => {
      throw new Error("zoom exploded");
    };
    t.begin();
    t.stream();
    await t.session.commit(job);
    const failed = t.last("import.failed");
    expect(failed?.rolledBack).toBe(true);
    expect(failed?.detail).toMatch(/zoom exploded/);
    expect(t.figma.page.children).toHaveLength(1);
  });

  it("does not run two imports at once", async () => {
    const t = setup({ gate: "vectors" });
    t.begin();
    t.stream();
    // Not running yet: a second begin replaces the pending job rather than stacking.
    t.begin("job-87654321");
    expect(t.sent.filter((m) => m.type === "import.accepted")).toHaveLength(2);
  });
});
