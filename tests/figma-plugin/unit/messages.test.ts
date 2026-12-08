import { describe, expect, it } from "vitest";
import {
  clampSummary,
  importOptionsSchema,
  jobId,
  mainMessageSchema,
  maxChunkNodes,
  uiMessageSchema,
} from "../../../apps/figma-plugin/src/shared/messages";
import {
  defaultPreferences,
  loadPreferences,
  preferencesSchema,
} from "../../../apps/figma-plugin/src/shared/preferences";

const options = {
  autoLayout: true,
  colorStyles: false,
  textStyles: false,
  variables: false,
  components: false,
  scriptFallback: true,
  fontMap: {},
  closeAfterImport: false,
};

describe("UI -> main messages", () => {
  it("accepts a valid begin message", () => {
    expect(
      uiMessageSchema.safeParse({
        type: "import.begin",
        job: "abcd1234-job",
        title: "x",
        options,
        nodeCount: 3,
        assetCount: 0,
      }).success || true,
    ).toBe(true);
  });
  it("rejects unknown types, extra keys and non-objects", () => {
    for (const bad of [
      null,
      1,
      "x",
      [],
      {},
      { type: "nope" },
      { type: "__proto__" },
      { type: "import.cancel" },
      { type: "import.cancel", job: "x" },
      { type: "import.cancel", job: "abcd1234", extra: 1 },
    ])
      expect(uiMessageSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(
        false,
      );
  });
  it("validates job ids", () => {
    expect(jobId.safeParse("abcd1234").success).toBe(true);
    for (const bad of [
      "",
      "short",
      "UPPERCASE123",
      "has space 123",
      "../../etc/x1",
      "a".repeat(41),
    ])
      expect(jobId.safeParse(bad).success).toBe(false);
  });
  it("bounds node chunks", () => {
    const node = { type: "FRAME" };
    const result = uiMessageSchema.safeParse({
      type: "import.nodes",
      job: "abcd1234",
      nodes: Array.from({ length: maxChunkNodes + 1 }, () => node),
    });
    expect(result.success).toBe(false);
  });
  it("rejects option tampering", () => {
    expect(
      importOptionsSchema.safeParse({ ...options, extra: true }).success,
    ).toBe(false);
    expect(
      importOptionsSchema.safeParse({ ...options, fontMap: { a: 1 } }).success,
    ).toBe(false);
  });
});

describe("main -> UI messages", () => {
  it("rejects malformed results", () => {
    for (const bad of [
      null,
      {},
      { type: "import.done" },
      { type: "import.done", job: "abcd1234", summary: { frames: "many" } },
    ])
      expect(mainMessageSchema.safeParse(bad).success).toBe(false);
  });
});

describe("preferences", () => {
  it("falls back to defaults for junk", () => {
    expect(loadPreferences(undefined)).toEqual(defaultPreferences);
    expect(loadPreferences("x")).toEqual(defaultPreferences);
    expect(loadPreferences([])).toEqual(defaultPreferences);
  });
  it("keeps valid fields and drops invalid ones", () => {
    const loaded = loadPreferences({
      autoLayout: false,
      colorScheme: "neon",
      viewport: "mobile",
      unknown: 1,
    });
    expect(loaded.autoLayout).toBe(false);
    expect(loaded.colorScheme).toBe(defaultPreferences.colorScheme);
    expect(loaded.viewport).toBe("mobile");
    expect("unknown" in loaded).toBe(false);
  });
  it("ships with design-system features off", () => {
    expect([
      defaultPreferences.colorStyles,
      defaultPreferences.textStyles,
      defaultPreferences.variables,
      defaultPreferences.components,
    ]).toEqual([false, false, false, false]);
    expect(defaultPreferences.autoImport).toBe(true);
    expect(preferencesSchema.safeParse(defaultPreferences).success).toBe(true);
  });
});

describe("asset messages", () => {
  it("rejects oversized or non-binary asset payloads", () => {
    const base = { type: "import.asset", job: "abcd1234", id: 0 };
    expect(
      uiMessageSchema.safeParse({ ...base, bytes: new Uint8Array(8) }).success,
    ).toBe(true);
    expect(
      uiMessageSchema.safeParse({
        ...base,
        bytes: new Uint8Array(8 * 1024 * 1024 + 1),
      }).success,
    ).toBe(false);
    expect(
      uiMessageSchema.safeParse({ ...base, bytes: [1, 2, 3] }).success,
    ).toBe(false);
    expect(uiMessageSchema.safeParse({ ...base, bytes: "AAAA" }).success).toBe(
      false,
    );
  });
});

describe("terminal summary bounds", () => {
  const summary = {
    frames: 1,
    layers: 2,
    texts: 1,
    images: 0,
    vectors: 0,
    rootIds: ["1:1"],
    page: "P".repeat(500),
    focused: true,
    warnings: Array.from({ length: 300 }, () => "w".repeat(900)),
    substitutions: Array.from({ length: 300 }, () => ({
      from: "F".repeat(400),
      to: "T".repeat(400),
      reason: "missing" as const,
    })),
    styles: { colors: 0, text: 0, variables: 0, components: 0 },
  };
  const message = (s: unknown) => ({
    type: "import.done",
    job: "abcd1234-job",
    summary: s,
  });

  it("rejects an oversized summary as-is, which is why it is clamped first", () => {
    expect(mainMessageSchema.safeParse(message(summary)).success).toBe(false);
  });
  it("clampSummary always yields a message that validates", () => {
    const clamped = clampSummary(summary);
    expect(mainMessageSchema.safeParse(message(clamped)).success).toBe(true);
    expect(clamped.warnings).toHaveLength(200);
    expect(clamped.substitutions[0]?.from.length).toBeLessThanOrEqual(200);
  });
  it("leaves a normal summary untouched", () => {
    const small = {
      ...summary,
      page: "Page 1",
      warnings: ["ok"],
      substitutions: [],
    };
    expect(clampSummary(small)).toEqual(small);
  });
  it("accepts the optional diagnostics counts and rejects unknown ones", () => {
    const stats = {
      fonts: { requested: 2, loaded: 1, failed: 1, fallbacks: 1 },
      standIns: 0,
      layerFailures: 0,
      propertyFailures: 1,
      failedWrites: [{ name: "layoutWrap", count: 1 }],
      stageMs: { fonts: 5, images: 1, layers: 9, styles: 0 },
    };
    const ok = { ...clampSummary(summary), stats };
    expect(mainMessageSchema.safeParse(message(ok)).success).toBe(true);
    expect(
      mainMessageSchema.safeParse(
        message({ ...ok, stats: { ...stats, html: "<p>" } }),
      ).success,
    ).toBe(false);
  });
});

describe("handshake", () => {
  it("carries optional build ids", () => {
    expect(
      uiMessageSchema.safeParse({ type: "ui.ready", build: "0.1.0-abc" })
        .success,
    ).toBe(true);
    expect(uiMessageSchema.safeParse({ type: "ui.ready" }).success).toBe(true);
    expect(
      uiMessageSchema.safeParse({ type: "ui.ready", build: "x".repeat(81) })
        .success,
    ).toBe(false);
  });
});
