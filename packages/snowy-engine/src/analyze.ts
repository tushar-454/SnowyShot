import { describeElement } from "./audit";
import { toBase64 } from "./bytes";
import { controlSpec, isNativeLook } from "./controls";
import {
  backdropFilter,
  blurPattern,
  decoration,
  filters,
  layerCount,
  readBlur,
  solidPaint,
  type Decoration,
} from "./fidelity";
import { parseContent, parseCounterList } from "./generated";
import { pseudoPosition, pseudoSpecs } from "./pseudo";
import { fullMatrix, rasterizeElement, rasterizePseudo } from "./raster";
import {
  canvasBlob,
  checkedImage,
  cssUrls,
  loadImage,
  rasterizeSvg,
  readPageResource,
  type ResourcePolicy,
} from "./resources";
import { isCanvas, isImage, isSvgRoot, isVideo } from "./dom";
import { elementName, maxElements } from "./scene";
import type { Holder, TextSpec } from "./synthetic";

export interface Embed {
  element: Element;
  host: Element;
  owner: Element;
  width: number;
  height: number;
  x: number;
  y: number;
  name: string;
  /** Set for synthetic text: the item id on its host. */
  synthetic?: string;
}

export interface AnalyzeInput {
  roots: Element[];
  fullPage: boolean;
  policy: ResourcePolicy;
  includeFields: boolean;
  shadowRootOf: (element: Element) => ShadowRoot | null;
  holder: Holder;
}

/** Deepest element nesting the converter walks. Beyond it the capture stops with a message. */
const maxDepth = 1500;
const defaultYield = 100;
const pause = () => new Promise<void>((resolve) => setTimeout(resolve));

const nonVisual = new Set([
  "script",
  "style",
  "head",
  "template",
  "noscript",
  "meta",
  "link",
  "title",
  "br",
  "wbr",
  "option",
  "optgroup",
  "datalist",
  "source",
  "track",
  "param",
  "area",
  "map",
  "base",
]);

const px = (value: string) => Number.parseFloat(value) || 0;
const why = (error: unknown) =>
  error instanceof Error ? error.message.slice(0, 100) : "unknown error";

/** Images and media are rasterized into IMAGE fills within these budgets. */
const rasterLimit = 8 * 1024 * 1024;
const rasterTotal = 24 * 1024 * 1024;

function renderedText(element: Element) {
  let text = "";
  for (const node of element.childNodes)
    if (node.nodeType === Node.TEXT_NODE) text += node.textContent;
  return text;
}

type FilterKind = "none" | "supported" | "raster";
function classifyFilter(value: string): FilterKind {
  const tokens = filters(value);
  if (!tokens.length) return "none";
  return tokens.every(
    (token) => blurPattern.test(token) || token.startsWith("drop-shadow("),
  )
    ? "supported"
    : "raster";
}

/** Border styles Figma strokes cannot draw. */
function exoticBorder(css: CSSStyleDeclaration) {
  return [
    [css.borderTopStyle, css.borderTopWidth],
    [css.borderRightStyle, css.borderRightWidth],
    [css.borderBottomStyle, css.borderBottomWidth],
    [css.borderLeftStyle, css.borderLeftWidth],
  ].some(
    ([style, width]) =>
      ["double", "groove", "ridge", "inset", "outset"].includes(style ?? "") &&
      px(width ?? "0") > 0,
  );
}

/** `background-clip` that differs per layer, e.g. a gradient border. */
function differentClips(css: CSSStyleDeclaration) {
  const clips = css.backgroundClip.split(",").map((value) => value.trim());
  return clips.length > 1 && new Set(clips).size > 1 && !clips.includes("text");
}

/** A solid outline drawn around the border box, as a native stroked frame. */
function outlineLayer(
  element: Element,
  css: CSSStyleDeclaration,
): Decoration | undefined {
  const width = px(css.outlineWidth);
  if (
    css.outlineStyle === "none" ||
    css.outlineStyle === "hidden" ||
    width <= 0
  )
    return undefined;
  const html = element as HTMLElement;
  const w = html.offsetWidth;
  const h = html.offsetHeight;
  if (!w || !h) return undefined;
  const stroke = solidPaint(css.outlineColor);
  if (!stroke) return undefined;
  const offset = px(css.outlineOffset);
  const grow = offset + width;
  const radius = px(css.borderTopLeftRadius);
  return {
    name: "outline",
    size: { x: w + grow * 2, y: h + grow * 2 },
    transform: { m00: 1, m01: 0, m02: -grow, m10: 0, m11: 1, m12: -grow },
    opacity: 1,
    fillPaints: [],
    strokePaints: [stroke],
    strokeWeight: width,
    cornerRadius: radius > 0 ? radius + grow : 0,
    effects: [],
  };
}

/** A simple background: one image, no repeat, cover or contain, centered. */
function simpleBackground(css: CSSStyleDeclaration) {
  const layers = layerCount(css.backgroundImage);
  if (layers !== 1) return false;
  return (
    css.backgroundRepeat === "no-repeat" &&
    ["cover", "contain"].includes(css.backgroundSize) &&
    ["50% 50%", "center", "center center"].includes(css.backgroundPosition)
  );
}

export async function analyze(input: AnalyzeInput) {
  const { roots, policy, holder } = input;
  if (!input.fullPage) {
    for (const root of roots) {
      for (
        let ancestor = root.parentElement;
        ancestor;
        ancestor = ancestor.parentElement
      ) {
        const outsideGlow = (["::before", "::after"] as const).some(
          (pseudo) => {
            const style = getComputedStyle(ancestor, pseudo);
            return (
              !["none", "normal"].includes(style.content) &&
              style.visibility === "visible" &&
              style.opacity !== "0" &&
              filters(style.filter).some(
                (token) => Number(blurPattern.exec(token)?.[1]) > 0,
              )
            );
          },
        );
        if (outsideGlow) {
          policy.warn(
            "The surrounding container has a decorative blur. Select that container to include the glow.",
          );
          break;
        }
      }
    }
  }
  const background = new Map<Element, string[]>();
  const raster = new Map<Element, Blob>();
  const boxRaster = new Map<Element, { blob: Blob; border: boolean }>();
  const blurs = new Map<Element, ReturnType<typeof readBlur>>();
  const decorations = new Map<Element, Decoration[]>();
  const visited = new WeakSet<Element>();
  const skipped = new WeakSet<Element>();
  const stretch = new Set<Element>();
  const reasons = new Map<Element, string>();
  const hidden = new Set<Element>();
  const hiddenSelf = new Set<Element>();
  const blends = new Map<Element, string>();
  const frames = new WeakSet<Element>();
  const leafHosts = new Set<Element>();
  const placeholders = new Map<Element, string>();
  const rasterRoots = new Set<Element>();
  const responsiveImages = new Map<string, Promise<Blob>>();
  const bengaliFamilies = new Set<string>();
  const embedded: Embed[] = [];
  const specs: TextSpec[] = [];
  const synthetic = new Map<Element, Set<string>>();
  const notes = {
    masked: 0,
    hidden: 0,
    placeholders: 0,
    raster: 0,
    complexSvg: 0,
    unloadedImages: 0,
    generatedImages: 0,
  };
  let elements = 0;
  let totalRaster = 0;
  const scopes = [...roots];

  const take = (blob: Blob, label: string) => {
    totalRaster += blob.size;
    if (blob.size > rasterLimit || totalRaster > rasterTotal)
      throw new Error(`${label} raster budget exceeded.`);
    return blob;
  };

  function addEmbed(element: Element, host: Element, owner: Element) {
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const hostRect = host.getBoundingClientRect();
    const isFrame = host.localName === "iframe" || host.localName === "frame";
    embedded.push({
      element,
      host,
      owner,
      width: Math.ceil(rect.width),
      height: Math.ceil(rect.height),
      name: elementName(element),
      x: rect.x + (isFrame ? host.clientLeft : -hostRect.x),
      y: rect.y + (isFrame ? host.clientTop : -hostRect.y),
    });
    scopes.push(element);
  }

  // Counters follow document order, which the pre-order walk below visits.
  const counters = new Map<string, number[]>();
  const counterLookup = (name: string) => counters.get(name) ?? [];
  type Frame = { created: string[] };
  type Item =
    | {
        enter: Element;
        level: number;
        scope: Element;
        frame: Frame | undefined;
      }
    | { leave: Frame };
  const track = (css: CSSStyleDeclaration, frame: Frame | undefined) => {
    if (!frame) return;
    const create = (name: string, value: number) => {
      const stack = counters.get(name) ?? [];
      if (frame.created.includes(name)) stack[stack.length - 1] = value;
      else {
        stack.push(value);
        frame.created.push(name);
      }
      counters.set(name, stack);
    };
    for (const { name, value } of parseCounterList(css.counterReset, 0))
      create(name, value);
    for (const { name, value } of parseCounterList(css.counterSet, 0)) {
      if (!counters.get(name)?.length) create(name, value);
      else {
        const stack = counters.get(name);
        if (stack) stack[stack.length - 1] = value;
      }
    }
    for (const { name, value } of parseCounterList(css.counterIncrement, 1)) {
      if (!counters.get(name)?.length) create(name, 0);
      const stack = counters.get(name);
      if (stack)
        stack[stack.length - 1] = (stack[stack.length - 1] ?? 0) + value;
    }
  };

  /**
   * A pseudo-element with an empty or image-only `content` that the native
   * decoration path cannot express is drawn into an image and placed as a layer.
   */
  async function pseudoImage(
    element: Element,
    hostCss: CSSStyleDeclaration,
    which: "::before" | "::after",
    scope: Element,
    generated: Decoration[],
  ) {
    const css = getComputedStyle(element, which);
    const tokens = parseContent(css.content);
    const empty = tokens.every(
      (token) => token.type === "string" && !token.value,
    );
    const image = tokens.find((token) => token.type === "url");
    const onlyImage = tokens.every(
      (token) =>
        token.type === "url" || (token.type === "string" && !token.value),
    );
    if (!(empty || (image && onlyImage))) return true; // text content is handled elsewhere
    if (css.visibility === "hidden" || css.opacity === "0") return true;
    try {
      const url =
        image && image.type === "url"
          ? await dataUrlOf(new URL(image.value, element.baseURI).href)
          : undefined;
      const keepBlur =
        empty &&
        readBlur(css, policy.warn).some(
          (effect) => effect.type === "FOREGROUND_BLUR",
        );
      const layer = keepBlur
        ? decoration(element, hostCss, which, () => {}, css, true)
        : undefined;
      const drawn = await rasterizePseudo(
        element,
        which,
        (node) => holder.mount(element.ownerDocument, node),
        policy,
        url,
        !!layer,
      );
      take(drawn.blob, "Generated content");
      if (layer) {
        layer.raster = drawn.blob;
        generated.push(layer);
        notes.generatedImages++;
        return true;
      }
      if (keepBlur)
        policy.warn(
          "A generated blur was drawn as an image and may be clipped in Figma.",
        );
      const hostRect = element.getBoundingClientRect();
      const at = pseudoPosition(element, hostCss, which, css, drawn, hostRect);
      const final = element.ownerDocument.createElement("div");
      final.style.cssText = `display:block;position:absolute;left:0;top:0;width:${drawn.width}px;height:${drawn.height}px;`;
      holder.mount(element.ownerDocument, final);
      visited.add(final);
      frames.add(final);
      frames.add(element);
      raster.set(final, drawn.blob);
      rasterRoots.add(final);
      embedded.push({
        element: final,
        host: element,
        owner: scope,
        width: Math.ceil(drawn.width),
        height: Math.ceil(drawn.height),
        x: at.x,
        y: at.y,
        name: which,
        synthetic: which,
      });
      notes.generatedImages++;
      return true;
    } catch (error) {
      policy.signal.throwIfAborted();
      policy.warn(`Generated content could not be drawn (${why(error)}).`);
      return true;
    }
  }

  async function dataUrlOf(url: string) {
    const blob = await readPageResource(url, policy);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return `data:${blob.type || "image/png"};base64,${toBase64(bytes)}`;
  }

  /** A centered caption for placeholders so a missing layer is never a blank box. */
  function addLabel(element: Element, scope: Element, text: string) {
    frames.add(element);
    specs.push({
      host: element,
      scope,
      id: "label",
      text,
      style: {
        color: "#6b7280",
        "font-family": "sans-serif",
        "font-size": "12px",
        "line-height": "16px",
        "text-align": "center",
      },
      width: Math.max(
        16,
        Math.floor(element.getBoundingClientRect().width) - 8,
      ),
      name: "Placeholder label",
      place: (size, rect) => ({
        x: Math.max(0, (rect.width - size.width) / 2),
        y: Math.max(0, (rect.height - size.height) / 2),
      }),
    });
  }

  async function planImage(element: HTMLImageElement, scope: Element) {
    const ready = element.complete && element.naturalWidth > 0;
    if (ready && element.currentSrc && element.currentSrc !== element.src) {
      // Upstream caches by fallback .src. Different responsive candidates of
      // the same fallback need separate fills to reflect currentSrc.
      try {
        let image = responsiveImages.get(element.currentSrc);
        if (!image) {
          image = loadImage(element, policy).then((blob) =>
            take(blob, "Responsive image"),
          );
          responsiveImages.set(element.currentSrc, image);
        }
        raster.set(element, await image);
      } catch {
        policy.signal.throwIfAborted();
        policy.warn(
          "A browser-selected responsive image could not be embedded.",
        );
      }
      return;
    }
    if (!ready) {
      const candidate = [
        "data-src",
        "data-lazy-src",
        "data-original",
        "data-lazy",
      ]
        .map((name) => element.getAttribute(name))
        .find((value) => value && !/\s/.test(value.trim()));
      let blob: Blob | undefined;
      if (candidate) {
        try {
          blob = await candidateImage(new URL(candidate, element.baseURI).href);
        } catch {
          policy.signal.throwIfAborted();
        }
      }
      if (blob) {
        raster.set(element, take(blob, "Lazy image"));
        return;
      }
      notes.unloadedImages++;
      placeholders.set(
        element,
        `Image (unavailable${element.alt ? `: ${element.alt.slice(0, 60)}` : ""})`,
      );
      addLabel(element, scope, element.alt.slice(0, 80) || "Image unavailable");
      return;
    }
    const css = getComputedStyle(element);
    const fit = css.objectFit;
    const position = css.objectPosition;
    const centered = ["50% 50%", "center", "center center"].includes(position);
    if (fit === "none" || fit === "scale-down" || !centered) {
      try {
        raster.set(
          element,
          take(await positionedImage(element, css), "Positioned image"),
        );
        stretch.add(element);
      } catch {
        policy.signal.throwIfAborted();
        policy.warn(
          "An image with object-position could not be embedded as shown.",
        );
      }
    }
  }

  /** Draws an image with its object-fit and object-position into the content box. */
  async function positionedImage(
    element: HTMLImageElement,
    css: CSSStyleDeclaration,
  ) {
    const rect = element.getBoundingClientRect();
    const width = Math.max(1, Math.round(rect.width));
    const height = Math.max(1, Math.round(rect.height));
    const nw = element.naturalWidth;
    const nh = element.naturalHeight;
    const fit = css.objectFit;
    let w = nw;
    let h = nh;
    if (fit === "fill") {
      w = width;
      h = height;
    } else if (fit === "contain" || fit === "cover" || fit === "scale-down") {
      const factor =
        fit === "cover"
          ? Math.max(width / nw, height / nh)
          : Math.min(
              width / nw,
              height / nh,
              fit === "scale-down" ? 1 : Infinity,
            );
      w = nw * factor;
      h = nh * factor;
    }
    const [px0 = "50%", py0 = "50%"] = css.objectPosition.split(/\s+/);
    const place = (value: string, free: number) =>
      value.endsWith("%") ? (free * Number.parseFloat(value)) / 100 : px(value);
    const x = place(px0, width - w);
    const y = place(py0, height - h);
    const scale = Math.min(2, Math.max(1, nw / width));
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(width * scale);
    canvas.height = Math.ceil(height * scale);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas is unavailable.");
    context.scale(scale, scale);
    context.drawImage(element, x, y, w, h);
    try {
      return await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(
          (blob) =>
            blob ? resolve(blob) : reject(new Error("Rasterization failed.")),
          "image/png",
        ),
      );
    } finally {
      canvas.width = 0;
    }
  }

  async function candidateImage(url: string) {
    const source = new URL(url);
    const local =
      ["data:", "blob:", "file:"].includes(source.protocol) ||
      source.origin === location.origin;
    if (!local) throw new Error("Lazy image is not local.");
    try {
      return await checkedImage(await readPageResource(url, policy));
    } catch {
      policy.signal.throwIfAborted();
      const image = new Image();
      image.src = url;
      await Promise.race([
        image.decode(),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("Image timed out.")), 3000),
        ),
      ]);
      return canvasBlob(image, image.naturalWidth, image.naturalHeight);
    }
  }

  async function planBackground(element: Element, css: CSSStyleDeclaration) {
    const value = css.backgroundImage;
    const hasUrl = value.includes("url(");
    const conic = /conic-gradient/.test(value);
    const repeating = /repeating-(?:linear|radial|conic)-gradient/.test(value);
    const borderImage = css.borderImageSource !== "none";
    const exotic = exoticBorder(css);
    const multiClip = differentClips(css);
    const keepBorder = borderImage || exotic || multiClip;
    // The converter paints only the first background layer.
    const layered = layerCount(value) > 1;
    const clipText =
      css.backgroundClip === "text" ||
      css.getPropertyValue("-webkit-background-clip") === "text";
    if (clipText) return false;
    if (
      hasUrl &&
      !conic &&
      !repeating &&
      !keepBorder &&
      !layered &&
      simpleBackground(css)
    ) {
      background.set(element, cssUrls(value, element.baseURI).slice(0, 1));
      return false;
    }
    if (!hasUrl && !conic && !repeating && !keepBorder && !layered)
      return false;
    try {
      const blob = take(
        await rasterizeElement(element, policy, {
          boxOnly: true,
          keepBorder,
          scale: 2,
        }),
        "Background",
      );
      boxRaster.set(element, { blob, border: keepBorder });
      notes.raster++;
      return true;
    } catch (error) {
      policy.signal.throwIfAborted();
      policy.warn(
        `A complex CSS background could not be drawn as shown (${why(error)}).`,
      );
      if (hasUrl)
        background.set(element, cssUrls(value, element.baseURI).slice(0, 1));
      return false;
    }
  }

  /** Does the subtree need a raster because Figma has no native equivalent? */
  function needsSubtreeRaster(element: Element, css: CSSStyleDeclaration) {
    if (element.namespaceURI === "http://www.w3.org/2000/svg") return false;
    if (isCanvas(element) || isVideo(element) || isImage(element)) return false;
    const reasonsList: string[] = [];
    const mask = css.maskImage || css.getPropertyValue("-webkit-mask-image");
    if (mask && mask !== "none") reasonsList.push("mask");
    if (css.clipPath !== "none") reasonsList.push("clip-path");
    if (
      classifyFilter(css.filter) === "raster" &&
      (element.firstChild || element.textContent)
    )
      reasonsList.push("filter");
    if (
      css.transform !== "none" ||
      css.rotate !== "none" ||
      css.scale !== "none" ||
      css.translate !== "none"
    ) {
      // Rotation, skew, flips and 3D cannot be kept natively: the converter
      // flattens a transformed element to its bounding box.
      const matrix = fullMatrix(css);
      const flat =
        matrix.is2D &&
        Math.abs(matrix.b) < 1e-6 &&
        Math.abs(matrix.c) < 1e-6 &&
        matrix.a > 0 &&
        matrix.d > 0;
      if (!flat && (element.firstElementChild || element.textContent?.trim()))
        reasonsList.push("transform");
    }
    if (css.writingMode.startsWith("vertical") && element.textContent?.trim())
      reasonsList.push("vertical text");
    return reasonsList.length ? reasonsList.join(", ") : undefined;
  }

  for (const scopeRoot of scopes) {
    const pending: Item[] = [
      { enter: scopeRoot, level: 0, scope: scopeRoot, frame: { created: [] } },
    ];
    while (pending.length) {
      policy.signal.throwIfAborted();
      const item = pending.pop();
      if (!item) break;
      if ("leave" in item) {
        for (const name of item.leave.created) {
          const stack = counters.get(name);
          stack?.pop();
          if (stack && !stack.length) counters.delete(name);
        }
        continue;
      }
      const { enter: element, level, scope, frame } = item;
      if (++elements > maxElements)
        throw new Error(
          `This page has more than ${maxElements.toLocaleString("en")} elements. Select a smaller region or element.`,
        );
      if (elements % defaultYield === 0) await pause();
      if (level > maxDepth)
        throw new Error(
          `This page nests elements more than ${maxDepth} levels deep. Select a deeper element.`,
        );
      const tag = element.localName;
      if (nonVisual.has(tag) || element.hasAttribute("data-snowyshot-host")) {
        skipped.add(element);
        continue;
      }
      const css = getComputedStyle(element);
      if (css.display === "none") {
        skipped.add(element);
        continue;
      }
      if (
        css.display !== "contents" &&
        element.namespaceURI !== "http://www.w3.org/2000/svg" &&
        element.getClientRects().length === 0
      ) {
        // Not rendered: closed <details> content, fallback content, unassigned slots.
        skipped.add(element);
        continue;
      }
      visited.add(element);
      if (frame) track(css, frame);
      const ownFrame: Frame = { created: [] };

      if (css.opacity === "0") {
        hidden.add(element);
        notes.hidden++;
      }
      if (css.visibility === "hidden") {
        hiddenSelf.add(element);
        notes.hidden++;
      }
      if (css.mixBlendMode !== "normal") blends.set(element, css.mixBlendMode);

      const shadow = input.shadowRootOf(element);
      if (shadow) {
        for (const child of Array.from(shadow.children))
          addEmbed(child, element, scope);
        for (const node of shadow.childNodes) {
          if (node.nodeType !== Node.TEXT_NODE || !node.textContent?.trim())
            continue;
          const text = node.textContent.trim();
          const range = element.ownerDocument.createRange();
          range.selectNodeContents(node);
          const box = range.getBoundingClientRect();
          if (box.width <= 0) continue;
          specs.push({
            host: element,
            scope,
            id: "text",
            text,
            style: {
              color: css.color,
              "font-family": css.fontFamily,
              "font-size": css.fontSize,
              "font-weight": css.fontWeight,
              "line-height": css.lineHeight,
            },
            name: "Shadow text",
            place: (_, rect) => ({
              x: box.left - rect.left,
              y: box.top - rect.top,
            }),
          });
        }
        frames.add(element);
      }

      if (tag === "iframe" || tag === "frame") {
        let doc: Document | null = null;
        try {
          doc = (element as HTMLIFrameElement).contentDocument;
        } catch {
          doc = null;
        }
        leafHosts.add(element);
        frames.add(element);
        if (doc?.body) addEmbed(doc.body, element, scope);
        else {
          placeholders.set(element, "iframe (cross-origin)");
          addLabel(element, scope, "iframe (cross-origin)");
          notes.placeholders++;
        }
      } else if (tag === "object" || tag === "embed") {
        leafHosts.add(element);
        frames.add(element);
        const source =
          (element as HTMLObjectElement).data ||
          (element as HTMLEmbedElement).src;
        const type = (element.getAttribute("type") || "").toLowerCase();
        let done = false;
        if (
          source &&
          (type.startsWith("image/") ||
            /\.(png|jpe?g|gif|webp|svg)(\?|#|$)/i.test(source))
        ) {
          try {
            raster.set(
              element,
              take(
                await candidateImage(new URL(source, element.baseURI).href),
                "Object",
              ),
            );
            done = true;
          } catch {
            policy.signal.throwIfAborted();
          }
        }
        if (!done) {
          placeholders.set(element, `${tag} (embedded content)`);
          addLabel(element, scope, `${tag} (embedded content)`);
          notes.placeholders++;
        }
        continue;
      }

      // Form controls: value, placeholder, checked state and labels.
      if (tag === "input" || tag === "textarea" || tag === "select") {
        frames.add(element);
        if (tag !== "input") leafHosts.add(element);
        if (
          tag === "input" &&
          (element as HTMLInputElement).type === "hidden"
        ) {
          skipped.add(element);
          continue;
        }
        const result = controlSpec(element, css, scope, input.includeFields);
        if (result) {
          specs.push(result.spec);
          if (result.masked) notes.masked++;
        }
      }
      if (isNativeLook(element)) {
        frames.add(element);
        leafHosts.add(element);
        try {
          raster.set(
            element,
            take(
              await rasterizeElement(element, policy, { scale: 2 }),
              "Control",
            ),
          );
          rasterRoots.add(element);
        } catch (error) {
          policy.signal.throwIfAborted();
          policy.warn(
            `A native form control could not be drawn as shown (${why(error)}).`,
          );
        }
        continue;
      }

      // Whole-subtree raster fallbacks for effects Figma cannot express.
      const subtreeReason = needsSubtreeRaster(element, css);
      if (subtreeReason) {
        try {
          const blob = take(
            await rasterizeElement(element, policy, {
              scale: 2,
              keepTransform:
                css.transform !== "none" ||
                css.rotate !== "none" ||
                css.scale !== "none" ||
                css.translate !== "none",
            }),
            "Subtree",
          );
          raster.set(element, blob);
          rasterRoots.add(element);
          frames.add(element);
          notes.raster++;
          policy.warn(
            `An element with ${subtreeReason} was drawn as an image because Figma has no equivalent.`,
          );
          continue;
        } catch (error) {
          policy.signal.throwIfAborted();
          policy.warn(
            `Some ${subtreeReason} effects may differ in Figma (${why(error)}).`,
          );
        }
      }
      const effects = readBlur(css, policy.warn);
      if (
        effects.length &&
        css.visibility === "visible" &&
        css.opacity !== "0"
      ) {
        blurs.set(element, effects);
        if (effects.some((effect) => effect.type === "BACKGROUND_BLUR")) {
          let hasOpaqueBackground = false;
          for (
            let ancestor = element.parentElement;
            ancestor && scope.contains(ancestor);
            ancestor = ancestor.parentElement
          ) {
            const style = getComputedStyle(ancestor);
            if (backdropFilter(style) !== "none") {
              policy.warn("Nested background blurs may differ in Figma.");
              break;
            }
            if (solidPaint(style.backgroundColor)?.opacity === 1) {
              hasOpaqueBackground = true;
              break;
            }
          }
          if (!input.fullPage && !hasOpaqueBackground)
            policy.warn(
              "Background blur uses the layers behind it. Select the shared container to include surrounding artwork.",
            );
        }
      }

      // Generated content. Empty absolutely positioned boxes become frames;
      // anything with text becomes text layers.
      const generated: Decoration[] = [];
      if (
        css.display !== "contents" &&
        !(tag === "input" || tag === "textarea" || tag === "select") &&
        tag !== "img" &&
        element.namespaceURI !== "http://www.w3.org/2000/svg"
      ) {
        const before = getComputedStyle(element, "::before");
        const after = getComputedStyle(element, "::after");
        const hasContent = (style: CSSStyleDeclaration) =>
          style.content !== "none" && style.content !== "normal";
        // Most elements have neither, which makes this the common cheap path.
        if (
          hasContent(before) ||
          hasContent(after) ||
          css.display === "list-item"
        ) {
          for (const pseudo of ["::before", "::after"] as const) {
            const own = pseudo === "::before" ? before : after;
            if (!hasContent(own)) continue;
            let unsupported = false;
            const layer = decoration(
              element,
              css,
              pseudo,
              () => {
                unsupported = true;
              },
              own,
            );
            if (layer) generated.push(layer);
            else if (unsupported) {
              const drawn = await pseudoImage(
                element,
                css,
                pseudo,
                scope,
                generated,
              );
              if (!drawn)
                policy.warn(
                  "Some CSS-generated pseudo-elements could not be drawn as shown.",
                );
            }
          }
          const texts = pseudoSpecs(element, css, scope, {
            counter: counterLookup,
            level: 0,
            warn: policy.warn,
            styles: { "::before": before, "::after": after },
          });
          if (texts.length) {
            specs.push(...texts);
            frames.add(element);
          }
        }
      }
      const outline = outlineLayer(element, css);
      if (outline) {
        generated.push(outline);
        frames.add(element);
      }
      if (generated.length) {
        decorations.set(element, generated);
        frames.add(element);
      }

      if (/[ঀ-৿]/u.test(renderedText(element))) {
        bengaliFamilies.add(
          (css.fontFamily.split(",")[0] ?? "")
            .replaceAll(/['"]/g, "")
            .trim()
            .toLowerCase(),
        );
      }

      if (
        (css.backgroundImage !== "none" ||
          css.borderImageSource !== "none" ||
          exoticBorder(css)) &&
        (await planBackground(element, css))
      ) {
        frames.add(element);
      }
      // Elements the converter would turn into a bare text layer, which cannot
      // carry a background image, gradient or box shadow of its own.
      if (
        (css.backgroundImage !== "none" &&
          css.backgroundClip !== "text" &&
          css.getPropertyValue("-webkit-background-clip") !== "text") ||
        css.boxShadow !== "none"
      )
        frames.add(element);

      if (isImage(element)) await planImage(element, scope);
      if (
        isSvgRoot(element) &&
        element.getBoundingClientRect().width > 0 &&
        element.getBoundingClientRect().height > 0 &&
        element.querySelector(
          "use,filter,mask,foreignObject,clipPath,pattern,marker,image,text,[fill^='url('],[stroke^='url('],[style*='url(']",
        )
      ) {
        try {
          raster.set(element, take(await rasterizeSvg(element, css), "SVG"));
          rasterRoots.add(element);
          frames.add(element);
          notes.complexSvg++;
          continue;
        } catch (error) {
          policy.signal.throwIfAborted();
          policy.warn(
            `Complex SVG features may differ in Figma (${describeElement(element)}: ${why(error)}).`,
          );
        }
      }
      if (isCanvas(element) || isVideo(element)) {
        frames.add(element);
        leafHosts.add(element);
        try {
          let blob: Blob | undefined;
          if (isCanvas(element))
            blob = await canvasBlob(element, element.width, element.height);
          else if (element.videoWidth)
            blob = await canvasBlob(
              element,
              element.videoWidth,
              element.videoHeight,
            );
          else if (element.poster)
            blob = await candidateImage(
              new URL(element.poster, element.baseURI).href,
            );
          if (blob) raster.set(element, take(blob, "Media"));
          else throw new Error("No frame available.");
        } catch {
          policy.signal.throwIfAborted();
          placeholders.set(element, `${tag} (no frame available)`);
          addLabel(element, scope, `${tag} (no frame available)`);
          notes.placeholders++;
        }
        continue;
      }

      if (leafHosts.has(element) && tag !== "iframe" && tag !== "frame") {
        // Children are fallback content that the browser does not render.
        continue;
      }
      pending.push({ leave: ownFrame });
      for (let i = element.children.length - 1; i >= 0; i--) {
        const child = element.children.item(i);
        if (!child) continue;
        if (shadow && (child as HTMLElement).assignedSlot === null) {
          skipped.add(child);
          continue;
        }
        pending.push({
          enter: child,
          level: level + 1,
          scope,
          frame: ownFrame,
        });
      }
    }
  }
  return {
    elements,
    background,
    raster,
    boxRaster,
    blurs,
    decorations,
    visited,
    stretch,
    skipped,
    reasons,
    hidden,
    hiddenSelf,
    blends,
    frames,
    leafHosts,
    placeholders,
    rasterRoots,
    bengaliFamilies,
    embedded,
    specs,
    synthetic,
    notes,
  };
}

export type Analysis = Awaited<ReturnType<typeof analyze>>;
