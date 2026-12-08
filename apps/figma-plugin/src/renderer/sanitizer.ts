import DOMPurify from "dompurify";
import {
  processDeclarations,
  processStylesheet,
  type ColorScheme,
  type CssContext,
} from "./css";
import {
  assetDataUri,
  checkedDataUri,
  classifyUrl,
  limits,
  type AssetResolver,
  type Warn,
} from "./policy";

export interface PrepareOptions {
  /** Path of the HTML document inside its project; relative URLs resolve from it. */
  entry: string;
  resolver: AssetResolver;
  scheme: ColorScheme;
  width: number;
  height: number;
  warn: Warn;
  /**
   * Trusted measurement bundle injected into the document. It is the only
   * script allowed to run; it is authorized by a per-render CSP nonce.
   */
  script?: { nonce: string; code: string };
}

/**
 * What the page tried to do with scripts. Page scripts are never run, so any
 * layout they would have built is missing from the import; these signals let
 * the plugin say so instead of reporting a clean result.
 */
export interface ScriptSignals {
  /** Executable `<script>` elements (JSON data blocks are not counted). */
  scripts: number;
  /** Scripts loaded from a file, which cannot be inspected here. */
  external: number;
  /** An inline script writes or clones DOM. */
  buildsDom: boolean;
  templates: number;
  noscripts: number;
  /** Selectors of empty containers that scripts probably fill, at most 5. */
  emptyMounts: string[];
}

export interface PreparedDocument {
  /** Self-contained document for a script-disabled, sandboxed iframe. */
  srcdoc: string;
  title: string;
  stats: {
    elements: number;
    stylesheets: number;
    inlinedAssets: number;
    blockedResources: number;
    removedScripts: number;
    scriptSignals: ScriptSignals;
  };
}

const domWriter =
  /\b(innerHTML|outerHTML|insertAdjacentHTML|appendChild|createElement|createElementNS|cloneNode|document\.write|ReactDOM|createApp|createRoot|\.append\(|\.prepend\(|\.replaceChildren\()/;
const dataScriptTypes =
  /^(application\/(ld\+)?json|importmap|speculationrules)$/i;
const mountTags = "div,section,main,article,aside,nav,ul,ol,tbody,form";
const mountHint =
  /(screen|app|root|mount|view|content|phone|stage|page|panel)/i;

export function analyzeScripts(doc: Document): ScriptSignals {
  const body = doc.body;
  const code = Array.from(doc.querySelectorAll("script")).filter(
    (el) => !dataScriptTypes.test(el.getAttribute("type")?.trim() ?? ""),
  );
  let buildsDom = false;
  for (const el of code)
    if (!el.hasAttribute("src") && domWriter.test(el.textContent ?? "")) {
      buildsDom = true;
      break;
    }
  const emptyMounts: string[] = [];
  for (const el of Array.from(body.querySelectorAll(mountTags))) {
    if (emptyMounts.length >= 5) break;
    if (el.children.length || (el.textContent ?? "").trim()) continue;
    const id = el.id.trim();
    const cls = (el.getAttribute("class") ?? "").trim();
    if (id) emptyMounts.push(`#${id.slice(0, 40)}`);
    else if (mountHint.test(cls))
      emptyMounts.push(`.${cls.split(/\s+/)[0]?.slice(0, 40) ?? ""}`);
  }
  return {
    scripts: code.length,
    external: code.filter((el) => el.hasAttribute("src")).length,
    buildsDom,
    templates: doc.querySelectorAll("template").length,
    noscripts: doc.querySelectorAll("noscript").length,
    emptyMounts,
  };
}

/** True when the import is probably missing content because scripts were not run. */
export function likelyScriptDependent(signals: ScriptSignals, elements = 0) {
  if (!signals.scripts) return false;
  return (
    signals.emptyMounts.length > 0 ||
    signals.templates > 0 ||
    (signals.buildsDom && elements < 40) ||
    (signals.external > 0 && elements < 25)
  );
}

export const csp = (nonce?: string) =>
  [
    "default-src 'none'",
    "img-src data:",
    "font-src data:",
    "style-src 'unsafe-inline'",
    "media-src 'none'",
    "connect-src 'none'",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    nonce ? `script-src 'nonce-${nonce}'` : "script-src 'none'",
  ].join("; ");

/** 1x1 transparent GIF used where a blocked image would have been. */
export const placeholderImage =
  "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

const forbiddenTags = [
  "script",
  "iframe",
  "frame",
  "frameset",
  "object",
  "embed",
  "applet",
  "base",
  "meta",
  "link",
  "style",
  "noscript",
  "template",
  "audio",
  "video",
  "track",
  "portal",
  "animate",
  "animatemotion",
  "animatetransform",
  "set",
  "mpath",
];
const forbiddenAttributes = [
  "formaction",
  "action",
  "ping",
  "srcdoc",
  "target",
  "loading",
  "fetchpriority",
  "http-equiv",
  "sandbox",
  "allow",
  "download",
];
const imageUrlAttributes = new Set(["src", "poster", "background"]);

/** Parses a `srcset` value without splitting on commas inside data URIs. */
export function parseSrcset(value: string) {
  const out: { url: string; descriptor: string }[] = [];
  let i = 0;
  const n = value.length;
  while (i < n) {
    while (i < n && /[\s,]/.test(value[i] ?? "")) i++;
    let start = i;
    while (i < n && !/\s/.test(value[i] ?? "")) i++;
    let url = value.slice(start, i);
    if (!url) break;
    let descriptor = "";
    if (url.endsWith(",")) {
      url = url.replace(/,+$/, "");
    } else {
      while (i < n && /\s/.test(value[i] ?? "")) i++;
      start = i;
      while (i < n && value[i] !== ",") i++;
      descriptor = value.slice(start, i).trim();
    }
    out.push({ url, descriptor });
  }
  return out;
}

export function prepareDocument(
  source: string,
  options: PrepareOptions,
): PreparedDocument {
  const { warn } = options;
  if (source.length > limits.htmlBytes)
    throw new Error("This HTML file is too large to import.");
  const parsed = new DOMParser().parseFromString(source, "text/html");
  const hasDoctype = Boolean(parsed.doctype);
  const state = { stylesheets: 0, blocked: 0, inlined: 0 };
  const css: CssContext = {
    resolver: options.resolver,
    scheme: options.scheme,
    warn,
    state,
  };
  let removedScripts = parsed.querySelectorAll("script").length;
  removedScripts += parsed.querySelectorAll("*").length
    ? Array.from(parsed.querySelectorAll("*")).reduce(
        (sum, el) =>
          sum +
          Array.from(el.attributes).filter((a) => /^on/i.test(a.name)).length,
        0,
      )
    : 0;
  const scriptSignals = analyzeScripts(parsed);
  if (removedScripts)
    warn(
      "Scripts and inline event handlers were removed. SnowyShot imports static HTML only.",
    );
  if (
    scriptSignals.scripts > 0 &&
    (scriptSignals.emptyMounts.length > 0 || scriptSignals.templates > 0)
  )
    warn(
      `This page builds part of its layout with JavaScript${
        scriptSignals.emptyMounts.length
          ? ` (${scriptSignals.emptyMounts.slice(0, 3).join(", ")} start empty)`
          : ""
      }. SnowyShot does not run page scripts, so those areas are likely missing from the import.`,
    );

  // Stylesheets keep their document order. They are processed with a CSS
  // parser, so every URL is resolved locally or blocked before rendering.
  const sheets: string[] = [];
  const title = parsed.title.trim().slice(0, 200);
  for (const node of Array.from(
    parsed.querySelectorAll("link[rel~='stylesheet' i], style"),
  )) {
    let text: string | undefined;
    let base = options.entry;
    if (node.localName === "link") {
      const href = node.getAttribute("href") ?? "";
      const kind = classifyUrl(href);
      if (kind === "relative") {
        const found = options.resolver.stylesheet(href, options.entry);
        if (found) {
          text = found.text;
          base = found.path;
          state.stylesheets++;
        } else {
          warn(`A local stylesheet was not found: ${href.slice(0, 120)}`);
        }
      } else if (kind !== "fragment") {
        warn(
          `A remote stylesheet was blocked to keep the import offline: ${href.slice(0, 120)}`,
        );
      }
    } else {
      text = node.textContent ?? "";
    }
    if (text) {
      let result = processStylesheet(text, base, css);
      const media = node.getAttribute("media")?.trim();
      if (media && !/^(all|screen)$/i.test(media))
        result =
          /print/i.test(media) && !/screen|all/i.test(media)
            ? ""
            : `@media ${media}{${result}}`;
      if (result) sheets.push(result);
    }
    node.remove();
  }

  const sanitized = DOMPurify.sanitize(parsed.body.innerHTML, {
    RETURN_DOM: true,
    USE_PROFILES: { html: true, svg: true, svgFilters: true },
    FORBID_TAGS: forbiddenTags,
    FORBID_ATTR: forbiddenAttributes,
    ALLOW_DATA_ATTR: true,
    ALLOW_ARIA_ATTR: true,
    ADD_ATTR: ["bgcolor", "background", "srcset"],
  }) as HTMLElement;
  const out = sanitized.ownerDocument;
  copyRootAttributes(parsed.documentElement, out.documentElement);
  copyRootAttributes(parsed.body, out.body);

  const elements = out.documentElement.querySelectorAll("*").length;
  if (elements > limits.elements)
    throw new Error("This page is too large. Simplify the HTML and retry.");

  rewriteAttributes(out.documentElement, options, css);

  const head = out.head;
  head.textContent = "";
  const add = (tag: string, attrs: Record<string, string>, text?: string) => {
    const el = out.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    if (text !== undefined) el.textContent = text;
    head.append(el);
  };
  add("meta", {
    "http-equiv": "Content-Security-Policy",
    content: csp(options.script?.nonce),
  });
  add("meta", { charset: "utf-8" });
  add("title", {}, title);
  add("style", {}, "html{scrollbar-width:none}");
  for (const sheet of sheets) add("style", {}, sheet);
  add("style", {}, freezeCss(options.scheme));
  if (options.script) {
    // Appended after sanitizing, so it is the only script in the document.
    add(
      "script",
      { nonce: options.script.nonce },
      options.script.code
        .replace(/<\/(script)/gi, "<\\/$1")
        .replace(/<!--/g, "<\\!--"),
    );
  }

  const srcdoc = `${hasDoctype ? "<!doctype html>" : ""}${out.documentElement.outerHTML}`;
  if (srcdoc.length > limits.documentChars)
    throw new Error("The imported page and its assets are too large.");
  return {
    srcdoc,
    title,
    stats: {
      elements,
      stylesheets: state.stylesheets,
      inlinedAssets: state.inlined,
      blockedResources: state.blocked,
      removedScripts,
      scriptSignals,
    },
  };
}

/**
 * Settles motion at its final state so captures are deterministic, and forces
 * the requested color scheme for `light-dark()` and `color-scheme` users.
 */
function freezeCss(scheme: ColorScheme) {
  return [
    "*,*::before,*::after{animation-duration:.001s!important;animation-delay:0s!important;animation-iteration-count:1!important;animation-fill-mode:both!important;transition:none!important;scroll-behavior:auto!important;caret-color:transparent!important}",
    `:root{color-scheme:${scheme}!important}`,
  ].join("");
}

function copyRootAttributes(from: Element, to: Element) {
  for (const { name } of Array.from(to.attributes)) to.removeAttribute(name);
  for (const { name, value } of Array.from(from.attributes)) {
    if (/^on/i.test(name) || !/^[a-z_][\w:.-]*$/i.test(name)) continue;
    to.setAttribute(name, value);
  }
}

function rewriteAttributes(
  root: Element,
  options: PrepareOptions,
  css: CssContext,
) {
  const { warn } = options;
  const resolveImage = (value: string) => {
    switch (classifyUrl(value)) {
      case "fragment":
        return value;
      case "data": {
        const ok = checkedDataUri(value, "image");
        if (!ok) css.state.blocked++;
        return ok ?? placeholderImage;
      }
      case "relative": {
        const asset = options.resolver.asset(value, options.entry);
        const uri = asset && assetDataUri(asset, "image");
        if (uri) {
          css.state.inlined++;
          return uri;
        }
        warn(`A local image was not found: ${value.slice(0, 120)}`);
        css.state.blocked++;
        return placeholderImage;
      }
      default:
        warn(
          `A remote image was blocked to keep the import offline: ${value.slice(0, 120)}`,
        );
        css.state.blocked++;
        return placeholderImage;
    }
  };

  const nodes = [root, ...Array.from(root.querySelectorAll("*"))];
  for (const el of nodes) {
    const tag = el.localName;
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      if (/^on/i.test(name)) {
        el.removeAttribute(attr.name);
      } else if (name === "style") {
        el.setAttribute(
          attr.name,
          processDeclarations(attr.value, options.entry, css),
        );
      } else if (imageUrlAttributes.has(name)) {
        el.setAttribute(attr.name, resolveImage(attr.value));
      } else if (name === "srcset" || name === "imagesrcset") {
        const parts = parseSrcset(attr.value).map(
          ({ url, descriptor }) =>
            `${resolveImage(url)}${descriptor ? ` ${descriptor}` : ""}`,
        );
        el.setAttribute(attr.name, parts.join(", "));
      } else if (name === "href" || name === "xlink:href") {
        if (["image", "feimage", "use"].includes(tag)) {
          const kind = classifyUrl(attr.value);
          if (tag === "use") {
            // Only same-document references are allowed.
            if (kind !== "fragment") el.removeAttribute(attr.name);
          } else {
            el.setAttribute(attr.name, resolveImage(attr.value));
          }
        } else if (/^\s*(javascript|vbscript|data):/i.test(attr.value)) {
          el.removeAttribute(attr.name);
        }
      }
    }
  }
}
