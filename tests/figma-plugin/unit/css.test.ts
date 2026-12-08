// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
  processDeclarations,
  processStylesheet,
  type CssContext,
} from "../../../apps/figma-plugin/src/renderer/css";
import type { AssetResolver } from "../../../apps/figma-plugin/src/renderer/policy";

const sheets: Record<string, string> = {
  "a.css": '@import "b.css"; .a{color:red}',
  "b.css": ".b{color:blue}",
  "loop.css": '@import "loop.css"; .l{color:green}',
};
const resolver: AssetResolver = {
  asset: () => undefined,
  stylesheet: (url) =>
    sheets[url] ? { text: sheets[url]!, path: url } : undefined,
};
const ctx = (scheme: "light" | "dark" = "light") => {
  const warnings: string[] = [];
  const context: CssContext = {
    resolver,
    scheme,
    warn: (m) => warnings.push(m),
    state: { stylesheets: 0, blocked: 0, inlined: 0 },
  };
  return { context, warnings };
};

describe("processStylesheet", () => {
  it("inlines local @import and keeps order", () => {
    const { context } = ctx();
    const css = processStylesheet(sheets["a.css"]!, "index.html", context);
    expect(css.indexOf(".b")).toBeLessThan(css.indexOf(".a"));
    expect(css).not.toContain("@import");
  });
  it("blocks remote @import and reports it", () => {
    const { context, warnings } = ctx();
    const css = processStylesheet(
      '@import url("https://e.com/x.css");.a{color:red}',
      "index.html",
      context,
    );
    expect(css).not.toContain("e.com");
    expect(warnings.join()).toMatch(/remote CSS @import was blocked/);
  });
  it("stops import loops", () => {
    const { context } = ctx();
    expect(() =>
      processStylesheet(sheets["loop.css"]!, "index.html", context),
    ).not.toThrow();
  });
  it("rewrites every remote url() form and counts them as blocked", () => {
    const { context } = ctx();
    const css = processStylesheet(
      ".a{background:url(https://e.com/a)}.b{cursor:url(//e.com/c),auto}.c{list-style:url('http://e.com/l')}.d{content:url(https://e.com/c)}.e{background:image-set('https://e.com/s' 1x)}.f{mask:url(file:///etc/passwd)}@font-face{font-family:F;src:url(ftp://e.com/f)}",
      "index.html",
      context,
    );
    expect(css).not.toMatch(/e\.com|file:|ftp:/);
    expect(context.state.blocked).toBeGreaterThan(3);
  });
  it("removes legacy script-capable declarations", () => {
    const { context } = ctx();
    const css = processStylesheet(
      ".a{behavior:url(x.htc);-moz-binding:url(x);width:expression(alert(1));color:red}",
      "index.html",
      context,
    );
    expect(css).not.toMatch(/behavior|-moz-binding|expression/i);
    expect(css).toContain("color:red");
  });
  it("keeps valid data URIs", () => {
    const { context } = ctx();
    const css = processStylesheet(
      ".a{background:url(data:image/gif;base64,R0lGODlhAQABAAAAACw=)}",
      "index.html",
      context,
    );
    expect(css).toContain("data:image/gif");
  });
  it("forces prefers-color-scheme to the chosen scheme", () => {
    const dark = ctx("dark").context;
    const light = ctx("light").context;
    const src =
      "@media (prefers-color-scheme: dark){.a{color:white}}@media (prefers-color-scheme: light){.a{color:black}}";
    const asDark = processStylesheet(src, "index.html", dark);
    const asLight = processStylesheet(src, "index.html", light);
    expect(asDark).not.toContain("prefers-color-scheme");
    expect(asLight).not.toContain("prefers-color-scheme");
    expect(asDark).not.toBe(asLight);
  });
  it("tolerates invalid CSS", () => {
    const { context } = ctx();
    expect(() =>
      processStylesheet("}{ .a{color:red ;; @@@ url(", "index.html", context),
    ).not.toThrow();
  });
});

describe("processDeclarations", () => {
  it("sanitizes inline styles", () => {
    const { context } = ctx();
    const out = processDeclarations(
      "color:red;background:url(https://e.com/a);width:expression(alert(1))",
      "index.html",
      context,
    );
    expect(out).toContain("color:red");
    expect(out).not.toMatch(/e\.com|expression/);
  });
});
