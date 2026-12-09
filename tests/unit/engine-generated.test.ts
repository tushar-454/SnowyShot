import { describe, expect, test } from "vitest";
import {
  formatCounter,
  markerText,
  parseContent,
  parseCounterList,
  parseQuotes,
  resolveContent,
} from "../../packages/snowy-engine/src/generated";

const quotes = (level: number): [string, string] =>
  level === 0 ? ["“", "”"] : ["‘", "’"];

describe("generated content parsing", () => {
  test("splits strings, counters, quotes and urls", () => {
    expect(parseContent('"Prefix: " counter(item) ". "')).toEqual([
      { type: "string", value: "Prefix: " },
      { type: "counter", name: "item", style: "decimal" },
      { type: "string", value: ". " },
    ]);
    expect(parseContent("open-quote")).toEqual([
      { type: "quote", kind: "open" },
    ]);
    expect(parseContent('url("a.png")')).toEqual([
      { type: "url", value: "a.png" },
    ]);
  });

  test("decodes CSS escapes and never throws on malformed input", () => {
    expect(parseContent('"\\2605"')).toEqual([{ type: "string", value: "★" }]);
    expect(() => parseContent('"unterminated counter(')).not.toThrow();
    expect(() => parseContent("")).not.toThrow();
  });
});

describe("generated content resolution", () => {
  test("counters use the innermost value and counters() joins every level", () => {
    const context = { counter: () => [1, 2, 3], quotes, level: 0 };
    expect(resolveContent(parseContent("counter(c)"), context)).toBe("3");
    expect(resolveContent(parseContent('counters(c, ".")'), context)).toBe(
      "1.2.3",
    );
  });

  test("an unset counter reads as zero", () => {
    expect(
      resolveContent(parseContent("counter(none)"), {
        counter: () => [],
        quotes,
        level: 0,
      }),
    ).toBe("0");
  });

  test("quotes nest and unsupported tokens are reported, not dropped silently", () => {
    const unsupported: string[] = [];
    const text = resolveContent(
      parseContent('open-quote "a" open-quote "b" close-quote close-quote'),
      { counter: () => [], quotes, level: 0 },
      (token) => unsupported.push(token.type),
    );
    expect(text).toBe("“a‘b’”");
    expect(unsupported).toEqual([]);
    const gradient: string[] = [];
    resolveContent(
      parseContent("linear-gradient(red, blue)"),
      { counter: () => [], quotes, level: 0 },
      (token) => gradient.push(token.type),
    );
    expect(gradient).toEqual(["unsupported"]);
  });
});

describe("counter styles and markers", () => {
  test("format common counter styles", () => {
    expect(formatCounter(4, "decimal")).toBe("4");
    expect(formatCounter(7, "decimal-leading-zero")).toBe("07");
    expect(formatCounter(3, "lower-alpha")).toBe("c");
    expect(formatCounter(27, "upper-alpha")).toBe("AA");
    expect(formatCounter(9, "lower-roman")).toBe("ix");
    expect(formatCounter(14, "upper-roman")).toBe("XIV");
  });

  test("list markers include their separator", () => {
    expect(markerText("decimal", 5)).toBe("5. ");
    expect(markerText("disc", 1)).toBe("• ");
    expect(markerText("none", 1)).toBe("");
    expect(markerText('"→ "', 1)).toBe("→ ");
  });

  test("counter-reset and counter-increment lists apply fallback values", () => {
    expect(parseCounterList("item 3 other", 0)).toEqual([
      { name: "item", value: 3 },
      { name: "other", value: 0 },
    ]);
    expect(parseCounterList("none", 1)).toEqual([]);
    expect(parseCounterList("a", 1)).toEqual([{ name: "a", value: 1 }]);
  });

  test("quotes parse pairs and fall back to curly quotes", () => {
    expect(parseQuotes('"<" ">"')).toEqual([["<", ">"]]);
    expect(parseQuotes("auto")[0]).toEqual(["“", "”"]);
  });
});
