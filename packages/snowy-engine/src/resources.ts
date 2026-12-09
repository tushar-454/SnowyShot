import { toBase64 } from "./bytes";
import type { FontLoader, ImageLoader } from "@figit/dom-to-figma";
import { maxAssetBytes, type Scene } from "./scene";

export interface ResourcePolicy {
  signal: AbortSignal;
  bundledFont: (name: string) => Promise<ArrayBuffer>;
  localFile?: (url: string) => Promise<Blob>;
  warn: (warning: string) => void;
}
export const urlPattern = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)/gi;

export function cssUrls(value: string, base: string) {
  return Array.from(value.matchAll(urlPattern)).flatMap((match) => {
    try {
      const value = match[1] ?? match[2] ?? match[3];
      return value ? [new URL(value, base).href] : [];
    } catch {
      return [];
    }
  });
}

export async function readBounded(response: Response, size = maxAssetBytes) {
  if (
    !response.ok ||
    !response.body ||
    Number(response.headers.get("content-length")) > size
  ) {
    throw new Error("Resource is unavailable or exceeds the size limit.");
  }
  const reader = response.body.getReader();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > size) throw new Error("Resource exceeds the size limit.");
      parts.push(new Uint8Array(value));
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return new Blob(parts, {
    type: response.headers.get("content-type")?.split(";")[0],
  });
}

export async function readPageResource(
  url: string,
  policy: Pick<ResourcePolicy, "signal" | "localFile">,
) {
  const source = new URL(url, document.baseURI);
  const signal = AbortSignal.any([policy.signal, AbortSignal.timeout(6500)]);
  signal.throwIfAborted();
  let blob: Blob;
  if (["data:", "blob:"].includes(source.protocol)) {
    if (source.href.length > (maxAssetBytes * 4) / 3 + 1024)
      throw new Error("Resource exceeds the size limit.");
    blob = await readBounded(await fetch(source, { signal }));
  } else if (
    source.protocol === "file:" &&
    location.protocol === "file:" &&
    policy.localFile
  ) {
    blob = await policy.localFile(source.href);
  } else if (
    ["http:", "https:"].includes(source.protocol) &&
    source.origin === location.origin &&
    !navigator.serviceWorker?.controller
  ) {
    blob = await readBounded(
      await fetch(source, {
        cache: "only-if-cached",
        mode: "same-origin",
        redirect: "error",
        signal,
      }),
    );
  } else {
    throw new Error("Resource is unavailable in the page cache.");
  }
  signal.throwIfAborted();
  if (!blob.size || blob.size > maxAssetBytes)
    throw new Error("Resource exceeds the size limit.");
  return blob;
}

export function canvasBlob(
  source: CanvasImageSource,
  width: number,
  height: number,
): Promise<Blob> {
  if (!width || !height || width * height > 24_000_000)
    throw new Error("Unsupported raster dimensions.");
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  try {
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas is unavailable.");
    context.drawImage(source, 0, 0, width, height);
    return new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) =>
        blob ? resolve(blob) : reject(new Error("Rasterization failed.")),
      );
    }).finally(() => {
      canvas.width = 0;
    });
  } catch (error) {
    canvas.width = 0;
    throw error;
  }
}

export async function checkedImage(blob: Blob) {
  if (
    blob.size > maxAssetBytes ||
    !/^image\/(png|jpe?g|gif|webp|avif|svg\+xml|x-icon|vnd.microsoft.icon)$/.test(
      blob.type,
    )
  ) {
    throw new Error("Unsupported image data.");
  }
  const bitmap = await createImageBitmap(blob);
  try {
    if (bitmap.width * bitmap.height > 24_000_000)
      throw new Error("Image dimensions exceed the limit.");
    return ["image/png", "image/jpeg", "image/gif"].includes(blob.type)
      ? blob
      : await canvasBlob(bitmap, bitmap.width, bitmap.height);
  } finally {
    bitmap.close();
  }
}

export async function loadImage(
  element: HTMLImageElement,
  policy: ResourcePolicy,
) {
  try {
    return await checkedImage(
      await readPageResource(element.currentSrc || element.src, policy),
    );
  } catch {
    policy.signal.throwIfAborted();
    return canvasBlob(element, element.naturalWidth, element.naturalHeight);
  }
}

/**
 * Draws serialized SVG markup to a PNG at `width` x `height` device pixels.
 * A `data:` URL is used on purpose: Chromium marks canvases tainted after
 * drawing a `blob:` SVG that contains a foreignObject.
 */
export async function svgToPng(svg: string, width: number, height: number) {
  const bytes = new TextEncoder().encode(svg);
  const url = `data:image/svg+xml;base64,${toBase64(bytes)}`;
  const image = new Image();
  image.decoding = "async";
  const loaded = new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () =>
      reject(new Error("The generated SVG could not be decoded."));
  });
  image.src = url;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      loaded,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("Rasterization timed out.")),
          5000,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
  return checkedImage(await canvasBlob(image, width, height));
}

const svgNamespace = "http://www.w3.org/2000/svg";
const presentation = [
  "fill",
  "fill-opacity",
  "fill-rule",
  "stroke",
  "stroke-width",
  "stroke-opacity",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-dasharray",
  "stroke-dashoffset",
  "opacity",
  "color",
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "letter-spacing",
  "text-anchor",
  "dominant-baseline",
  "visibility",
] as const;

/**
 * Serializes an inline SVG as a standalone image. Definitions it references
 * from elsewhere in the document (`<use href="#sprite">`, gradients, masks,
 * clip paths) are copied into the clone, and the computed presentation of every
 * element is written inline so class based styling survives.
 */
export async function rasterizeSvg(
  element: SVGSVGElement,
  css: CSSStyleDeclaration,
) {
  const bounds = element.getBoundingClientRect();
  const clone = element.cloneNode(true) as SVGSVGElement;
  const doc = element.ownerDocument;
  const sources = [element, ...Array.from(element.querySelectorAll("*"))];
  const copies = [clone, ...Array.from(clone.querySelectorAll("*"))];
  for (let i = 0; i < sources.length; i++) {
    const source = sources[i];
    const copy = copies[i];
    if (!source || !copy || !(copy as SVGElement).style) continue;
    const computed = getComputedStyle(source);
    for (const name of presentation)
      (copy as SVGElement).style.setProperty(
        name,
        computed.getPropertyValue(name),
      );
  }
  const pending = new Set<string>();
  const copied = new Set<string>();
  const collect = (node: Element) => {
    const text = new XMLSerializer().serializeToString(node);
    for (const match of text.matchAll(
      /url\(["']?#([^)"'\s]+)["']?\)|href="#([^"]+)"/g,
    )) {
      const id = match[1] ?? match[2];
      if (id) pending.add(id);
    }
  };
  collect(clone);
  const defs = doc.createElementNS(svgNamespace, "defs");
  while (pending.size) {
    const [id] = pending;
    if (id === undefined) break;
    pending.delete(id);
    if (copied.has(id)) continue;
    copied.add(id);
    if (clone.querySelector(`[id="${CSS.escape(id)}"]`)) continue;
    const found = doc.getElementById(id);
    if (!found) continue;
    const copy = found.cloneNode(true) as Element;
    defs.append(copy);
    collect(copy);
  }
  if (defs.childNodes.length) clone.prepend(defs);
  clone.setAttribute("xmlns", svgNamespace);
  clone.setAttribute("xmlns:xlink", "http://www.w3.org/1999/xlink");
  // Render at twice the CSS size so the bitmap stays sharp when scaled in Figma.
  const density = bounds.width * bounds.height * 4 > 16_000_000 ? 1 : 2;
  clone.setAttribute("width", String(Math.ceil(bounds.width * density)));
  clone.setAttribute("height", String(Math.ceil(bounds.height * density)));
  if (!clone.getAttribute("viewBox") && bounds.width && bounds.height)
    clone.setAttribute("viewBox", `0 0 ${bounds.width} ${bounds.height}`);
  clone.style.setProperty("color", css.color);
  // The serialized SVG is decoded as an image. It is never inserted into a document.
  return svgToPng(
    new XMLSerializer().serializeToString(clone),
    Math.ceil(bounds.width * density),
    Math.ceil(bounds.height * density),
  );
}

export function createImageLoader(policy: ResourcePolicy): ImageLoader {
  let total = 0;
  return async ({ element }) => {
    try {
      const blob = await loadImage(element, policy);
      policy.signal.throwIfAborted();
      total += blob.size;
      if (total > 20 * 1024 * 1024) throw new Error("Image budget exceeded.");
      return { bytes: await blob.arrayBuffer(), mimeType: blob.type };
    } catch (error) {
      if (!policy.signal.aborted)
        policy.warn(
          `Image unavailable offline or too large (${element.alt?.slice(0, 90) || "unnamed image"}).`,
        );
      throw error;
    }
  };
}

// Numeric rule types are realm-independent, unlike `instanceof` checks, so
// stylesheets from sandboxed same-origin frames are inspected correctly.
const ruleType = { import: 3, fontFace: 5 } as const;

export interface FontFaceSource {
  family: string;
  weight: string;
  style: string;
  urls: string[];
}

export function discoverFonts(
  doc: Document,
  resolvedStyles: ReadonlyMap<string, CSSStyleSheet> = new Map(),
): FontFaceSource[] {
  const faces: FontFaceSource[] = [];
  const visited = new Set<CSSStyleSheet>();
  function walk(rules: CSSRuleList, base: string, depth: number) {
    if (depth > 16) return;
    for (const rule of rules) {
      if (faces.length >= 256) return;
      if (rule.type === ruleType.fontFace) {
        const face = rule as CSSFontFaceRule;
        faces.push({
          family: normalizeFamily(face.style.getPropertyValue("font-family")),
          weight: face.style.getPropertyValue("font-weight") || "400",
          style: face.style.getPropertyValue("font-style") || "normal",
          urls: cssUrls(face.style.getPropertyValue("src"), base),
        });
      } else if (rule.type === ruleType.import) {
        const imported = (rule as CSSImportRule).styleSheet;
        if (imported) sheet(imported, depth + 1);
      } else if ("cssRules" in rule) {
        walk((rule as CSSGroupingRule).cssRules, base, depth + 1);
      }
    }
  }
  function sheet(stylesheet: CSSStyleSheet, depth: number) {
    if (visited.has(stylesheet)) return;
    visited.add(stylesheet);
    try {
      walk(stylesheet.cssRules, stylesheet.href || doc.baseURI, depth);
    } catch {
      /* Chromium restricts cross-origin stylesheets. */
    }
  }
  for (const stylesheet of [...doc.styleSheets, ...doc.adoptedStyleSheets])
    sheet(stylesheet, 0);
  for (const [url, stylesheet] of resolvedStyles)
    walk(stylesheet.cssRules, url, 0);
  return faces;
}

function normalizeFamily(family: string) {
  return family.trim().replace(/^['"]|['"]$/g, "");
}

function faceWeight(weight: string) {
  if (weight === "normal") return 400;
  if (weight === "bold") return 700;
  return Number.parseInt(weight, 10) || 400;
}

function validFont(bytes: ArrayBuffer) {
  if (bytes.byteLength < 12) return false;
  const magic = new DataView(bytes).getUint32(0);
  return [0x00010000, 0x4f54544f, 0x774f4646, 0x774f4632].includes(magic);
}

export function createFontLoader(
  policy: ResourcePolicy,
  doc: Document,
  metadata: Scene["fonts"],
  bengaliFamilies: ReadonlySet<string>,
): FontLoader {
  let sources: Promise<FontFaceSource[]> | undefined;
  function findSources() {
    return (sources ??= (async () => {
      const recovered = new Map<string, CSSStyleSheet>();
      if (doc.location.protocol === "file:" && policy.localFile) {
        for (const sheet of [...doc.styleSheets].slice(0, 30)) {
          let inaccessible = false;
          try {
            void sheet.cssRules;
          } catch {
            inaccessible = true;
          }
          if (!inaccessible || !sheet.href?.startsWith("file:")) continue;
          try {
            const blob = await readPageResource(sheet.href, policy);
            if (blob.size > 512 * 1024) continue;
            const parserSheet = new CSSStyleSheet();
            // An unattached constructable sheet parses @font-face without loading its sources.
            parserSheet.replaceSync(await blob.text());
            recovered.set(sheet.href, parserSheet);
          } catch {
            policy.signal.throwIfAborted();
          }
        }
      }
      return discoverFonts(doc, recovered);
    })());
  }
  const bundled = new Map<string, Promise<ArrayBuffer>>();
  return async ({ family, weight, italic }) => {
    const name = normalizeFamily(family).toLowerCase();
    const matches = (await findSources())
      .filter((face) => face.family.toLowerCase() === name)
      .sort((a, b) => score(a) - score(b));
    function score(face: FontFaceSource) {
      return (
        Math.abs(faceWeight(face.weight) - weight) +
        Number((face.style !== "normal") !== italic) * 1000
      );
    }
    for (const face of matches) {
      for (const url of face.urls) {
        try {
          const bytes = await (
            await readPageResource(url, policy)
          ).arrayBuffer();
          if (!validFont(bytes)) continue;
          if (score(face))
            policy.warn(`Closest available font face used for ${family}.`);
          metadata.push({ family, weight, italic, resolution: "page" });
          return {
            bytes,
            resolvedWeight: faceWeight(face.weight),
            resolvedItalic: face.style !== "normal",
          };
        } catch {
          policy.signal.throwIfAborted();
        }
      }
    }
    const bangla = name === "noto sans bengali" || bengaliFamilies.has(name);
    const resolvedFamily = bangla ? "Noto Sans Bengali" : "Noto Sans";
    const variant =
      `${weight >= 600 ? "Bold" : ""}${italic && !bangla ? "Italic" : ""}` ||
      "Regular";
    const file = `NotoSans${bangla ? "Bengali" : ""}-${variant}.ttf`;
    let bytes = bundled.get(file);
    if (!bytes) {
      bytes = policy.bundledFont(file);
      bundled.set(file, bytes);
    }
    const exact =
      family.toLowerCase() === resolvedFamily.toLowerCase() &&
      [400, 700].includes(weight) &&
      !(bangla && italic);
    if (!exact)
      policy.warn(
        `Font metrics approximated for ${family}. Figma will look for the original family.`,
      );
    metadata.push({
      family: family.slice(0, 200),
      weight,
      italic,
      resolution: exact ? "bundled" : "fallback",
    });
    return {
      bytes: await bytes,
      resolvedFamily: exact ? family : resolvedFamily,
      resolvedWeight: exact ? weight : undefined,
      resolvedItalic: exact ? italic : undefined,
    };
  };
}
