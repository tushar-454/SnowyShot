import { describe, expect, it } from "vitest";
import {
  assetDataUri,
  checkedDataUri,
  classifyUrl,
  limits,
  mimeAllowed,
  sniffMime,
} from "../../../apps/figma-plugin/src/renderer/policy";

const png = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0,
]);

describe("classifyUrl", () => {
  it.each([
    ["#frag", "fragment"],
    ["data:image/png;base64,AAAA", "data"],
    ["DATA:image/png,x", "data"],
    ["img/a.png", "relative"],
    ["../a.png", "relative"],
    ["/abs/a.png", "relative"],
    ["https://example.com/a.png", "external"],
    ["http://127.0.0.1/a", "external"],
    ["//cdn.example.com/a.png", "external"],
    ["file:///etc/passwd", "external"],
    ["chrome-extension://abc/x", "external"],
    ["ftp://host/x", "external"],
    ["javascript:alert(1)", "external"],
    ["blob:https://x/1", "external"],
  ])("%s -> %s", (value, kind) => expect(classifyUrl(value)).toBe(kind));

  it("sees through whitespace and control characters browsers ignore", () => {
    expect(classifyUrl("ja\tva\nscript:alert(1)")).toBe("external");
    expect(classifyUrl(" \u0001https://example.com/x")).toBe("external");
    expect(classifyUrl("ht\ntps://example.com")).toBe("external");
  });
});

describe("data URIs", () => {
  it("accepts allowed image types and rejects script-capable or unknown types", () => {
    expect(checkedDataUri("data:image/png;base64,AAAA", "image")).toBeDefined();
    expect(
      checkedDataUri("data:image/svg+xml;utf8,<svg/>", "image"),
    ).toBeDefined();
    expect(
      checkedDataUri("data:text/html;base64,AAAA", "image"),
    ).toBeUndefined();
    expect(
      checkedDataUri("data:application/javascript,alert(1)", "image"),
    ).toBeUndefined();
    expect(checkedDataUri("data:,hello", "image")).toBeUndefined();
    expect(
      checkedDataUri("data:font/woff2;base64,AAAA", "image"),
    ).toBeUndefined();
    expect(checkedDataUri("data:font/woff2;base64,AAAA", "font")).toBeDefined();
  });
  it("rejects oversized data URIs", () => {
    const big = "data:image/png;base64," + "A".repeat(limits.assetBytes * 2);
    expect(checkedDataUri(big, "image")).toBeUndefined();
  });
});

describe("local assets", () => {
  it("trusts content over the declared type", () => {
    expect(sniffMime(png, "text/html")).toBe("image/png");
    expect(assetDataUri({ mime: "text/html", bytes: png }, "image")).toMatch(
      /^data:image\/png;base64,/,
    );
  });
  it("rejects HTML or script disguised as an image", () => {
    const html = new TextEncoder().encode(
      "<html><script>alert(1)</script></html>",
    );
    expect(
      assetDataUri({ mime: "image/png", bytes: html }, "image"),
    ).toBeUndefined();
  });
  it("rejects empty and oversized assets", () => {
    expect(
      assetDataUri({ mime: "image/png", bytes: new Uint8Array() }, "image"),
    ).toBeUndefined();
    expect(
      assetDataUri(
        { mime: "image/png", bytes: new Uint8Array(limits.assetBytes + 1) },
        "image",
      ),
    ).toBeUndefined();
  });
  it("recognizes SVG text and keeps it as an image", () => {
    const svg = new TextEncoder().encode(
      '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"/>',
    );
    expect(
      assetDataUri({ mime: "application/octet-stream", bytes: svg }, "image"),
    ).toMatch(/^data:image\/svg\+xml;/);
  });
  it("mimeAllowed separates image and font types", () => {
    expect(mimeAllowed("image/webp", "image")).toBe(true);
    expect(mimeAllowed("font/woff2", "image")).toBe(false);
    expect(mimeAllowed("image/png", "font")).toBe(false);
  });
});
