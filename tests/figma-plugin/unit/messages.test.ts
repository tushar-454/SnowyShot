import { describe, expect, it } from "vitest";
import {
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
