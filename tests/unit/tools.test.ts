import { describe, expect, test } from "vitest";
import { contrast, spacing } from "../../apps/extension/lib/inspect";
import { requests } from "../../apps/extension/lib/messages";
import { region } from "../../apps/extension/lib/screenshot";
import {
  defaults,
  extraTools,
  settingsSchema,
  toggleableTools,
  tools,
} from "../../apps/extension/lib/settings";
import { localResource } from "../../apps/extension/lib/local-resource";

describe("tool geometry", () => {
  test("normalizes reverse-direction drag and independent edge distances", () => {
    expect(region({ x: 90, y: 32 }, { x: 20, y: 80 })).toEqual({
      x: 20,
      y: 32,
      width: 70,
      height: 48,
    });
    const a = { x: 0, y: 0, width: 12, height: 9 };
    expect(spacing(a, { x: 3, y: 32, width: 7, height: 14 })).toEqual({
      horizontal: 0,
      vertical: 23,
    });
    expect(spacing(a, { x: 20, y: 1, width: 7, height: 3 })).toEqual({
      horizontal: 8,
      vertical: 0,
    });
  });

  test("computes contrast with alpha and rejects invalid colors", () => {
    expect(contrast("#000", "#fff")).toBe(21);
    expect(contrast("#fff", "#fff")).toBe(1);
    expect(contrast("rgb(0 0 0 / 0)", "#fff")).toBe(1);
    expect(contrast("invalid", "#111")).toBeNull();
  });
});

test("validates extension requests and settings", () => {
  expect(
    requests.safeParse({
      kind: "file.read",
      url: "file:///design/art.css",
      script: "ignored?",
    }).success,
  ).toBe(false);
  expect(
    requests.safeParse({
      kind: "screen.capture",
      mode: "crop",
      highResolution: true,
      rect: { x: 0, y: 0, width: 55, height: 50 },
    }).success,
  ).toBe(true);
  expect(
    requests.safeParse({
      kind: "emulate",
      device: { width: 2, height: 400, deviceScaleFactor: 2, mobile: true },
    }).success,
  ).toBe(false);
  expect(settingsSchema.safeParse(defaults).success).toBe(true);
  expect(
    settingsSchema.safeParse({ ...defaults, engine: "another" }).success,
  ).toBe(false);
});

test("bounds privileged local reads to normalized supported sibling assets", () => {
  expect(
    localResource("file:///design/index.html", "file:///design/art.svg").mime,
  ).toBe("image/svg+xml");
  expect(() =>
    localResource("file:///design/index.html", "file:///design/..%2Fart.svg"),
  ).toThrow();
  expect(() =>
    localResource(
      "file:///design/index.html",
      "file:///design-other/password.ttf",
    ),
  ).toThrow();
  expect(() =>
    localResource("file:///design/index.html", "file:///design/session.json"),
  ).toThrow();
  expect(() =>
    localResource(
      "file:///design/index.html",
      "https://domain.test/design/art.svg",
    ),
  ).toThrow();
});

test("fills new output preferences in a saved version-one backup", () => {
  const legacy = {
    version: 1,
    theme: "dark",
    hidden: ["Media"],
    autoLayout: false,
    history: true,
    retention: 50,
    format: "jpeg",
    quality: 80,
    highResolution: false,
    localAssets: true,
    shortcut: "Q",
  };
  expect(settingsSchema.parse(legacy)).toEqual({
    ...legacy,
    screenshotOutput: "preview",
    colorFormat: "HEX",
    figmaMode: "full",
  });
});

test("accepts the font tool and keeps every menu tool a known tool", () => {
  expect(
    settingsSchema.safeParse({ ...defaults, hidden: ["Font", "Measure"] })
      .success,
  ).toBe(true);
  for (const tool of [...toggleableTools, ...extraTools])
    expect(tools).toContain(tool);
  expect(
    settingsSchema.safeParse({ ...defaults, hidden: ["Unknown"] }).success,
  ).toBe(false);
});

test("validates screenshot hand-off messages", () => {
  const ok = {
    kind: "screenshot.open",
    png: "iVBORw0KGgo=",
    width: 4,
    height: 2,
  };
  expect(requests.safeParse(ok).success).toBe(true);
  expect(requests.safeParse({ ...ok, png: "not base64!" }).success).toBe(false);
  expect(requests.safeParse({ ...ok, width: 0 }).success).toBe(false);
  expect(requests.safeParse({ ...ok, extra: 1 }).success).toBe(false);
});
