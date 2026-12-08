// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { analyzeHtmlCode } from "../../../apps/figma-plugin/src/inputs/html-code";
import {
  InputError,
  decodeHtml,
  readHtmlFile,
  sourceKindOf,
} from "../../../apps/figma-plugin/src/inputs/html-file";

describe("sourceKindOf", () => {
  it.each([
    ["a.html", "html"],
    ["A.HTM", "html"],
    ["a.xhtml", "html"],
    ["site.zip", "zip"],
    ["x.snowyshot", "snowyshot"],
    ["a.txt", undefined],
    ["a.html.exe", undefined],
  ])("%s", (name, kind) => expect(sourceKindOf(name)).toBe(kind));
});

describe("decodeHtml", () => {
  it("handles UTF-8 with and without BOM", () => {
    const text = "<p>বাংলা é</p>";
    expect(decodeHtml(new TextEncoder().encode(text))).toBe(text);
    expect(
      decodeHtml(
        Uint8Array.from([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(text)]),
      ),
    ).toBe(text);
  });
  it("honors a declared legacy charset", () => {
    const bytes = Uint8Array.from([
      ...new TextEncoder().encode('<meta charset="iso-8859-1"><p>'),
      0xe9,
      ...new TextEncoder().encode("</p>"),
    ]);
    expect(decodeHtml(bytes)).toContain("é");
  });
  it("falls back to UTF-8 for unknown labels", () => {
    expect(
      decodeHtml(
        new TextEncoder().encode('<meta charset="nonsense-9"><p>x</p>'),
      ),
    ).toContain("<p>x</p>");
  });
});

describe("readHtmlFile", () => {
  it("reads HTML", async () => {
    expect(
      await readHtmlFile(new File(["<h1>x</h1>"], "a.html")),
    ).toMatchObject({ name: "a.html", html: "<h1>x</h1>" });
  });
  it.each([
    [new File(["<h1>x</h1>"], "a.txt"), /not an HTML file/],
    [new File([""], "a.html"), /empty/],
    [new File(["just words"], "a.html"), /No HTML markup/],
  ])("rejects bad input %#", async (file, message) => {
    await expect(readHtmlFile(file)).rejects.toThrow(message);
    await expect(readHtmlFile(file)).rejects.toBeInstanceOf(InputError);
  });
});

describe("analyzeHtmlCode", () => {
  it("rejects empty and markup-free input", () => {
    expect(analyzeHtmlCode("  ").ok).toBe(false);
    expect(analyzeHtmlCode("just text").ok).toBe(false);
  });
  it("accepts a page and reports scripts and remote resources as notes", () => {
    const r = analyzeHtmlCode(
      '<!doctype html><script>x()</script><img src="https://e.com/a.png"><style>a{background:url(https://e.com/b)}</style><p>Hi</p>',
    );
    expect(r.ok).toBe(true);
    expect(r.notes.join(" ")).toMatch(/script.*ignored/);
    expect(r.notes.join(" ")).toMatch(/remote resource/);
  });
  it("does not load or run anything while inspecting", () => {
    let ran = false;
    (globalThis as { __ran?: () => void }).__ran = () => (ran = true);
    analyzeHtmlCode(
      '<img src="x" onerror="__ran()"><script>__ran()</script><p>x</p>',
    );
    expect(ran).toBe(false);
  });
  it("flags an empty body", () => {
    expect(
      analyzeHtmlCode("<!doctype html><html><body></body></html>").ok,
    ).toBe(false);
  });
});
