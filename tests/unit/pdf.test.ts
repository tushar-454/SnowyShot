import { describe, expect, test } from "vitest";
import { pdfFromJpeg } from "../../apps/extension/lib/pdf";

const text = (bytes: Uint8Array) => new TextDecoder("latin1").decode(bytes);

describe("pdf encoder", () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);
  const pdf = pdfFromJpeg(jpeg, 800, 600);
  const source = text(pdf);

  test("writes a single-page document with a header and trailer", () => {
    expect(source.startsWith("%PDF-1.4")).toBe(true);
    expect(source.trimEnd().endsWith("%%EOF")).toBe(true);
    expect(source).toContain("/Type /Catalog");
    expect(source).toMatch(/\/Count 1/);
    expect(source).toContain("/Filter /DCTDecode");
    expect(source).toContain("/Width 800");
    expect(source).toContain("/Height 600");
    expect(source).toContain("/MediaBox [0 0 600 450]");
  });

  test("embeds the JPEG bytes unchanged", () => {
    const at = pdf.findIndex(
      (_, index) => pdf[index] === 0xff && pdf[index + 1] === 0xd8,
    );
    expect(at).toBeGreaterThan(0);
    expect([...pdf.slice(at, at + jpeg.length)]).toEqual([...jpeg]);
  });

  test("cross-reference offsets point at their objects", () => {
    const start = Number(/startxref\n(\d+)/.exec(source)?.[1]);
    expect(source.slice(start, start + 4)).toBe("xref");
    const entries = [...source.slice(start).matchAll(/(\d{10}) 00000 n/g)];
    expect(entries.length).toBeGreaterThanOrEqual(5);
    entries.forEach((entry, index) => {
      const offset = Number(entry[1]);
      expect(source.slice(offset, offset + 8)).toMatch(
        new RegExp(`^${index + 1} 0 obj`),
      );
    });
  });

  test("rejects empty data and invalid dimensions", () => {
    expect(() => pdfFromJpeg(new Uint8Array(), 10, 10)).toThrow();
    expect(() => pdfFromJpeg(jpeg, 0, 10)).toThrow();
  });
});
