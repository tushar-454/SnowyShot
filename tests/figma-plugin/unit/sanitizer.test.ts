// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
  analyzeScripts,
  csp,
  likelyScriptDependent,
  parseSrcset,
  prepareDocument,
  placeholderImage,
} from "../../../apps/figma-plugin/src/renderer/sanitizer";
import {
  emptyResolver,
  type AssetResolver,
} from "../../../apps/figma-plugin/src/renderer/policy";

const png = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4,
]);
const resolver: AssetResolver = {
  asset: (url) =>
    url === "img/a.png" ? { mime: "image/png", bytes: png } : undefined,
  stylesheet: (url) =>
    url === "site.css"
      ? { text: "h1{color:#0a0}", path: "site.css" }
      : undefined,
};

function prepare(
  html: string,
  extra: Partial<Parameters<typeof prepareDocument>[1]> = {},
) {
  const warnings: string[] = [];
  const out = prepareDocument(html, {
    entry: "index.html",
    resolver,
    scheme: "light",
    width: 1440,
    height: 900,
    warn: (m) => warnings.push(m),
    ...extra,
  });
  return {
    ...out,
    warnings,
    doc: new DOMParser().parseFromString(out.srcdoc, "text/html"),
  };
}

describe("prepareDocument", () => {
  it("removes scripts, event handlers, frames, objects and forms' targets", () => {
    const { doc, warnings } = prepare(
      '<body onload="x()"><script>alert(1)</script><h1 onclick="x()">Hi</h1><iframe src="https://e.com"></iframe><object data="x"></object><embed src="x"><form action="https://e.com"><button formaction="https://e.com">Go</button></form></body>',
    );
    expect(doc.querySelector("script")).toBeNull();
    expect(doc.querySelector("iframe,object,embed")).toBeNull();
    expect(doc.querySelector("[onclick],[onload]")).toBeNull();
    expect(doc.querySelector("form")?.hasAttribute("action")).toBe(false);
    expect(doc.querySelector("button")?.hasAttribute("formaction")).toBe(false);
    expect(doc.querySelector("h1")?.textContent).toBe("Hi");
    expect(warnings.join(" ")).toMatch(
      /scripts and inline event handlers were removed/i,
    );
  });

  it("blocks remote images, srcset, svg images and replaces them with a placeholder", () => {
    const { doc, srcdoc, warnings } = prepare(
      '<img src="https://e.com/a.png"><img srcset="https://e.com/a.png 1x, //e.com/b.png 2x"><svg><image href="https://e.com/x.png"/></svg><video poster="https://e.com/p.png"></video>',
    );
    expect(srcdoc).not.toContain("e.com");
    expect(doc.querySelector("img")?.getAttribute("src")).toBe(
      placeholderImage,
    );
    expect(warnings.join(" ")).toMatch(/remote image was blocked/i);
  });

  it("inlines local images as data URIs and keeps valid data URIs", () => {
    const { doc } = prepare(
      '<img src="img/a.png"><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">',
    );
    const [a, b] = Array.from(doc.querySelectorAll("img"));
    expect(a?.getAttribute("src")).toMatch(/^data:image\/png;base64,/);
    expect(b?.getAttribute("src")).toMatch(/^data:image\/gif/);
  });

  it("rejects data URIs that are not images", () => {
    const { doc } = prepare(
      '<img src="data:text/html;base64,PHNjcmlwdD4="><img src="javascript:alert(1)">',
    );
    const sources = Array.from(doc.querySelectorAll("img")).map((img) =>
      img.getAttribute("src"),
    );
    // A rejected URL is replaced by a placeholder or dropped entirely; never kept.
    for (const src of sources) expect([placeholderImage, null]).toContain(src);
    expect(sources[0]).toBe(placeholderImage);
  });

  it("drops javascript: and data: links", () => {
    const { doc } = prepare(
      '<a href="javascript:alert(1)">a</a><a href=" JaVa\nScRiPt:alert(1)">b</a><a href="data:text/html,x">c</a><a href="#ok">d</a>',
    );
    const links = Array.from(doc.querySelectorAll("a")).map((a) =>
      a.getAttribute("href"),
    );
    expect(links).toEqual([null, null, null, "#ok"]);
  });

  it("resolves local stylesheets and removes remote ones", () => {
    const { srcdoc, warnings } = prepare(
      '<link rel="stylesheet" href="site.css"><link rel="stylesheet" href="https://e.com/a.css"><link rel="stylesheet" href="missing.css"><h1>x</h1>',
    );
    expect(srcdoc).toContain("color:#0a0");
    expect(srcdoc).not.toContain("e.com");
    expect(warnings.join(" ")).toMatch(/remote stylesheet was blocked/i);
    expect(warnings.join(" ")).toMatch(/stylesheet was not found/i);
  });

  it("rewrites CSS url() in style elements and style attributes", () => {
    const { srcdoc } = prepare(
      '<style>.a{background:url(https://e.com/a.png)}@font-face{font-family:X;src:url(//e.com/f.woff2)}.b{background-image:image-set(url(https://e.com/s.png) 1x)}</style><div style="background:url(http://e.com/i.png);width:expression(alert(1))"></div>',
    );
    expect(srcdoc).not.toMatch(/e\.com/);
    expect(srcdoc).not.toMatch(/expression\(/i);
  });

  it("sets a strict CSP and no script by default", () => {
    const { doc } = prepare("<p>x</p>");
    const policy =
      doc
        .querySelector('meta[http-equiv="Content-Security-Policy"]')
        ?.getAttribute("content") ?? "";
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("script-src 'none'");
    expect(policy).toContain("connect-src 'none'");
    expect(policy).toContain("img-src data:");
    expect(doc.querySelector("script")).toBeNull();
  });

  it("injects only the trusted script, authorized by a nonce, and escapes closing tags", () => {
    const { doc } = prepare("<p>x</p><script>evil()</script>", {
      script: { nonce: "abc123", code: "const s='</script><!--';" },
    });
    const scripts = Array.from(doc.querySelectorAll("script"));
    expect(scripts).toHaveLength(1);
    expect(scripts[0]?.getAttribute("nonce")).toBe("abc123");
    expect(scripts[0]?.textContent).toContain("<\\/script>");
    expect(scripts[0]?.textContent).not.toContain("evil");
    const policy =
      doc
        .querySelector('meta[http-equiv="Content-Security-Policy"]')
        ?.getAttribute("content") ?? "";
    expect(policy).toContain("script-src 'nonce-abc123'");
    expect(csp("n")).toContain("script-src 'nonce-n'");
  });

  it("neutralizes style-based remote loads inside SVG and MathML", () => {
    const { srcdoc } = prepare(
      '<svg><style>@import url(https://e.com/x.css);rect{fill:url(https://e.com/p)}</style><use href="https://e.com/s.svg#i"/></svg><math><mi href="javascript:x">x</mi></math>',
    );
    expect(srcdoc).not.toMatch(/e\.com|javascript:/);
  });

  it("rejects oversized or over-complex pages", () => {
    expect(() => prepare("x".repeat(26 * 1024 * 1024))).toThrow(/too large/i);
    expect(() => prepare("<i></i>".repeat(12_100))).toThrow(/too large/i);
  });

  it("uses an empty resolver without throwing", () => {
    expect(() =>
      prepare('<img src="a.png"><link rel="stylesheet" href="a.css">', {
        resolver: emptyResolver,
      }),
    ).not.toThrow();
  });
});

describe("parseSrcset", () => {
  it("keeps commas inside data URIs", () => {
    expect(parseSrcset("data:image/png;base64,AAAA 1x, b.png 2x")).toEqual([
      { url: "data:image/png;base64,AAAA", descriptor: "1x" },
      { url: "b.png", descriptor: "2x" },
    ]);
  });
});

describe("script dependence", () => {
  const phone = `<!doctype html><html><head><script>
    const screens = { home: "<p>Hello</p>" };
    function show(id){ document.getElementById("phoneScreen").innerHTML = screens[id]; }
    show("home");
  </script></head><body>
    <header><h1>PeptoMemo</h1></header>
    <div class="phone"><div id="phoneScreen"></div></div>
  </body></html>`;

  it("detects a script-filled phone screen that starts empty", () => {
    const { stats, warnings } = prepare(phone);
    expect(stats.scriptSignals).toMatchObject({
      scripts: 1,
      buildsDom: true,
      emptyMounts: ["#phoneScreen"],
    });
    expect(warnings.join(" ")).toMatch(
      /builds part of its layout with JavaScript \(#phoneScreen start empty\)/,
    );
    expect(likelyScriptDependent(stats.scriptSignals, 6)).toBe(true);
  });

  it("does not cry wolf for a static page with a harmless script", () => {
    const { stats, warnings } = prepare(
      "<body><h1>Hi</h1><p>Plenty of static words here.</p><script>console.log(1)</script></body>",
    );
    expect(stats.scriptSignals.emptyMounts).toEqual([]);
    expect(warnings.join(" ")).not.toMatch(/builds part of its layout/);
    expect(likelyScriptDependent(stats.scriptSignals, 200)).toBe(false);
  });

  it("ignores JSON data blocks and pages without scripts", () => {
    const { stats } = prepare(
      '<body><div id="x"></div><script type="application/ld+json">{"a":1}</script></body>',
    );
    expect(stats.scriptSignals.scripts).toBe(0);
    expect(likelyScriptDependent(stats.scriptSignals, 1)).toBe(false);
  });

  it("flags template-driven pages and external scripts on sparse pages", () => {
    const templ = analyzeScripts(
      new DOMParser().parseFromString(
        "<body><template><p>x</p></template><script>go()</script></body>",
        "text/html",
      ),
    );
    expect(templ.templates).toBe(1);
    expect(likelyScriptDependent(templ, 500)).toBe(true);
    const external = analyzeScripts(
      new DOMParser().parseFromString(
        '<body><script src="app.js"></script></body>',
        "text/html",
      ),
    );
    expect(likelyScriptDependent(external, 10)).toBe(true);
    expect(likelyScriptDependent(external, 400)).toBe(false);
  });
});
