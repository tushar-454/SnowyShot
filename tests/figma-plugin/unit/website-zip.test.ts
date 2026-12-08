import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { InputError } from "../../../apps/figma-plugin/src/inputs/html-file";
import {
  createProjectResolver,
  readProjectZip,
  resolveProjectPath,
  safePath,
  zipLimits,
} from "../../../apps/figma-plugin/src/inputs/website-zip";

const zip = (
  entries: Record<string, string | Uint8Array>,
  level: 0 | 9 = 6 as never,
) =>
  zipSync(
    Object.fromEntries(
      Object.entries(entries).map(([k, v]) => [
        k,
        typeof v === "string" ? strToU8(v) : v,
      ]),
    ),
    { level },
  );

describe("safePath", () => {
  it.each([
    "../a.html",
    "a/../../b",
    "/etc/passwd",
    "C:/x.html",
    "c:\\x",
    "a\0b.html",
    "..\\a.html",
    "..",
  ])("rejects %j", (p) => expect(safePath(p)).toBeUndefined());
  it("normalizes harmless paths", () => {
    expect(safePath("a//b/./c.html")).toBe("a/b/c.html");
    expect(safePath("a\\b.html")).toBe("a/b.html");
  });
  it("limits path length", () =>
    expect(safePath("a".repeat(zipLimits.pathLength + 1))).toBeUndefined());
});

describe("readProjectZip", () => {
  it("lists pages root-first and ignores macOS metadata", () => {
    const project = readProjectZip(
      zip({
        "z/deep/page.html": "<p>x</p>",
        "index.html": "<p>i</p>",
        "about.html": "<p>a</p>",
        "__MACOSX/._index.html": "x",
        ".DS_Store": "x",
      }),
    );
    expect(project.pages).toEqual([
      "about.html",
      "index.html",
      "z/deep/page.html",
    ]);
    expect(project.files.has("__MACOSX/._index.html")).toBe(false);
  });
  it("rejects traversal and absolute paths", () => {
    expect(() =>
      readProjectZip(zip({ "index.html": "x", "../evil.html": "x" })),
    ).toThrow(/unsafe file path/i);
    expect(() => readProjectZip(zip({ "/abs.html": "x" }))).toThrow(InputError);
  });
  it("rejects non-ZIP and empty input", () => {
    expect(() => readProjectZip(new Uint8Array(100))).toThrow(
      /not a valid ZIP/i,
    );
    expect(() => readProjectZip(new Uint8Array(3))).toThrow(InputError);
  });
  it("rejects a ZIP without HTML", () => {
    expect(() => readProjectZip(zip({ "a.txt": "x" }))).toThrow(/no HTML/i);
  });
  it("stops a decompression bomb before it fills memory", () => {
    const bomb = new Uint8Array(zipLimits.entryBytes + 1024 * 1024); // compresses to ~50 KB
    const started = Date.now();
    expect(() =>
      readProjectZip(zip({ "index.html": "<p/>", "bomb.bin": bomb }, 9)),
    ).toThrow(/expands to more data/i);
    expect(Date.now() - started).toBeLessThan(20_000);
  });
  it("rejects too many files", () => {
    const many: Record<string, string> = { "index.html": "<p/>" };
    for (let i = 0; i < zipLimits.files + 5; i++) many["f/" + i + ".txt"] = "";
    expect(() => readProjectZip(zip(many, 0))).toThrow(/too many files/i);
  });
  it("rejects truncated archives without crashing", () => {
    const good = zip({ "index.html": "<h1>Hello world</h1>".repeat(100) });
    expect(() => readProjectZip(good.subarray(0, good.length - 30))).toThrow(
      InputError,
    );
  });
});

describe("project resolver", () => {
  const project = readProjectZip(
    zip({
      "site/index.html": "<p/>",
      "site/css/a.css": "a{}",
      "site/img/Logo.PNG": Uint8Array.from([0x89, 0x50, 0x4e, 0x47]),
      "other.html": "<p/>",
    }),
  );
  const resolver = createProjectResolver(project);
  it("resolves relative paths from the page directory", () => {
    expect(resolveProjectPath("css/a.css", "site/index.html")).toBe(
      "site/css/a.css",
    );
    expect(resolveProjectPath("../other.html", "site/index.html")).toBe(
      "other.html",
    );
    expect(resolveProjectPath("img/a.png?v=2#x", "site/index.html")).toBe(
      "site/img/a.png",
    );
  });
  it("never resolves outside the project", () => {
    expect(
      resolveProjectPath("../../../etc/passwd", "site/index.html"),
    ).toBeUndefined();
    expect(
      resolveProjectPath("%2e%2e/%2e%2e/%2e%2e/x", "site/index.html"),
    ).toBeUndefined();
  });
  it("finds assets case-insensitively and reports a type from the extension", () => {
    expect(resolver.asset("img/logo.png", "site/index.html")?.mime).toBe(
      "image/png",
    );
    expect(resolver.asset("missing.png", "site/index.html")).toBeUndefined();
    expect(resolver.stylesheet("css/a.css", "site/index.html")?.text).toBe(
      "a{}",
    );
  });
});
