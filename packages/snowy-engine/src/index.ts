import { createFigmaConverter, type FigmaClipboard } from "@figit/dom-to-figma";
import { encodeFigmaData } from "@figit/fig-kiwi";
import { analyze, type Analysis, type Embed } from "./analyze";
import {
  auditDocument,
  buildReport,
  compareTrace,
  coverageWarnings,
  describeElement,
  summarize,
  type CoverageReport,
  type OwnLayer,
  type ResolvedEntry,
} from "./audit";
import { toHex } from "./bytes";
import { validateLayers } from "./clipboard";
import {
  glassFill,
  pageCanvas,
  solidPaint,
  type Decoration,
  type Layer,
} from "./fidelity";
import { hash as digest } from "./hash";
import {
  checkedImage,
  createFontLoader,
  createImageLoader,
  readPageResource,
  type ResourcePolicy,
} from "./resources";
import {
  captureBounds,
  captureNames,
  maxCaptureBytes,
  sceneSchema,
  type Capture,
  type Scene,
} from "./scene";
import { Holder } from "./synthetic";
import { measureTextLines } from "./text-lines";
import { resolveDomPath } from "./trace";

export { clipboardHtml } from "./clipboard";
export {
  cssUrls,
  canvasBlob,
  discoverFonts,
  readPageResource,
  readBounded,
} from "./resources";
export type { Capture, Coverage, Scene } from "./scene";
export type { CoverageReport } from "./audit";
export {
  buildReport,
  compareGeometry,
  controlText,
  coverageWarnings,
  isSensitiveInput,
  summarize,
} from "./audit";
export { maskText } from "./controls";

type FrameRequest = {
  roots: Element[];
  fullPage: boolean;
  autoLayout: boolean;
  /** Display label supplied by the extension for its top-level capture frames. */
  sourceLabel?: string;
  /**
   * Trusted offline imports of local HTML files set this. Live capture masks
   * passwords, card numbers, one-time codes and fields that use
   * `-webkit-text-security`; with this flag only passwords stay masked, because
   * a browser never draws their characters either.
   */
  includeFields?: boolean;
  /** Run the coverage audit and report unconverted elements (default true). */
  audit?: boolean;
  /**
   * Resolves a shadow root, including closed ones. Extensions pass
   * `chrome.dom.openOrClosedShadowRoot`; the default reads open roots only.
   */
  shadowRoot?: (element: Element) => ShadowRoot | null;
  progress: (stage: string, percent: number) => void;
} & Omit<ResourcePolicy, "warn">;

type FrameNode = Extract<
  FigmaClipboard["nodeChanges"][number],
  { type: "FRAME" }
>;
type Paint = NonNullable<FrameNode["fillPaints"]>[number];

const pause = () => new Promise<void>((resolve) => setTimeout(resolve));

const blendModes: Record<string, string> = {
  multiply: "MULTIPLY",
  screen: "SCREEN",
  overlay: "OVERLAY",
  darken: "DARKEN",
  lighten: "LIGHTEN",
  "color-dodge": "COLOR_DODGE",
  "color-burn": "COLOR_BURN",
  "hard-light": "HARD_LIGHT",
  "soft-light": "SOFT_LIGHT",
  difference: "DIFFERENCE",
  exclusion: "EXCLUSION",
  hue: "HUE",
  saturation: "SATURATION",
  color: "COLOR",
  luminosity: "LUMINOSITY",
};

const defaultShadowRoot = (element: Element) => element.shadowRoot;
function pageShadowRoot(): (element: Element) => ShadowRoot | null {
  const dom = (
    globalThis as unknown as {
      chrome?: {
        dom?: { openOrClosedShadowRoot?: (e: Element) => ShadowRoot | null };
      };
    }
  ).chrome?.dom;
  const reader = dom?.openOrClosedShadowRoot;
  if (!reader) return defaultShadowRoot;
  // The API only accepts HTML elements and throws for anything else.
  return (element) => {
    if (element.namespaceURI !== "http://www.w3.org/1999/xhtml")
      return defaultShadowRoot(element);
    try {
      return reader.call(dom, element);
    } catch {
      return defaultShadowRoot(element);
    }
  };
}

async function imagePaint(
  blob: Blob,
  scale: "FILL" | "FIT" | "STRETCH",
  document: FigmaClipboard,
  cache: Map<string, Paint>,
): Promise<Paint> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const hash = await digest("SHA-1", bytes);
  const key = toHex(hash);
  const found = cache.get(key);
  if (found) return { ...found, imageScaleMode: scale } as Paint;
  const dataBlob = document.blobs.length;
  document.blobs.push({ bytes: Array.from(bytes) });
  const paint: Paint = {
    type: "IMAGE",
    opacity: 1,
    visible: true,
    blendMode: "NORMAL",
    imageScaleMode: scale,
    image: { hash: Array.from(hash), dataBlob },
  };
  cache.set(key, paint);
  return paint;
}

/** Loads lazy and still-loading images so they have pixels to capture. */
async function primeImages(
  roots: Element[],
  policy: ResourcePolicy,
  restores: (() => void)[],
) {
  const waits: Promise<unknown>[] = [];
  let lazy = 0;
  for (const root of roots) {
    for (const image of root.querySelectorAll("img")) {
      if (image.complete && image.naturalWidth > 0) continue;
      const source = image.currentSrc || image.src || image.srcset;
      if (!source) continue;
      let timeout = 2500;
      if (image.loading === "lazy") {
        if (++lazy > 300) {
          policy.warn("Some lazy images beyond the first 300 were not loaded.");
          break;
        }
        const previous = image.getAttribute("loading");
        image.setAttribute("loading", "eager");
        restores.push(() => {
          if (previous === null) image.removeAttribute("loading");
          else image.setAttribute("loading", previous);
        });
        timeout = 4000;
      }
      waits.push(
        Promise.race([
          image.decode(),
          new Promise((resolve) => setTimeout(resolve, timeout)),
        ]).catch(() => undefined),
      );
    }
  }
  if (waits.length) await Promise.all(waits);
  policy.signal.throwIfAborted();
}

/** A readable layer name: aria-label, id, first class or the tag. */
function layerName(element: Element, fallback: string) {
  const label = element.getAttribute("aria-label")?.trim();
  if (label) return label.slice(0, 80);
  const tag = element.localName;
  if (element.id) return `${tag}#${element.id}`.slice(0, 80);
  const first = element.classList.item(0);
  if (first) return `${tag}.${first}`.slice(0, 80);
  return fallback || tag;
}

/**
 * The normalized, encoder-independent conversion result. Both the clipboard
 * exporter (`capture`) and native importers (the Figma plugin) consume it.
 */
export interface Conversion {
  scene: Scene;
  document: FigmaClipboard;
  /** Full coverage audit when `audit` was not disabled. */
  audit?: CoverageReport;
}

interface RunContext {
  policy: ResourcePolicy;
  roots: Element[];
  frames: {
    element: Element;
    name: string;
    title: string;
    width: number;
    height: number;
    x: number;
    y: number;
  }[];
  document: Document;
  started: number;
  warn: (message: string) => void;
  warnings: Set<string>;
  restores: (() => void)[];
  holder: Holder;
}

export class SnowyEngine {
  /** Converts a live DOM selection and encodes it for the Figma clipboard. */
  async capture(request: FrameRequest): Promise<Capture> {
    const { scene, document, audit } = await this.convert(request);
    request.progress("Encoding clipboard", 90);
    await pause();
    request.signal.throwIfAborted();
    const bytes = new Uint8Array(encodeFigmaData(document).figBytes);
    if (bytes.length > maxCaptureBytes)
      throw new Error("Figma capture is too large. Select fewer elements.");
    request.progress("Ready to copy", 100);
    return { scene, bytes, audit };
  }

  /**
   * Runs the single conversion pipeline and returns the validated node
   * document without encoding it. This is the engine's only conversion path.
   * Every temporary change to the page is undone before it returns or throws.
   */
  async convert(request: FrameRequest): Promise<Conversion> {
    const started = performance.now();
    const warnings = new Set<string>();
    const warn = (message: string) => {
      if (warnings.size < 149) warnings.add(message.slice(0, 350));
    };
    const policy = { ...request, warn };
    const roots = Array.from(new Set(request.roots));
    if (
      !roots.length ||
      roots.length > 32 ||
      roots.some((root) => !root.isConnected)
    ) {
      throw new Error("Select up to 32 elements that are still on this page.");
    }
    const first = roots[0];
    if (!first) throw new Error("Select at least one element.");
    const document = first.ownerDocument;
    if (roots.some((root) => root.ownerDocument !== document))
      throw new Error("Select elements from a single document.");
    request.progress("Analyzing webpage", 5);
    const frames = roots.map((element) => ({
      element,
      ...captureNames(element, request.fullPage, request.sourceLabel),
      ...captureBounds(element, request.fullPage),
      x: 0,
      y: 0,
    }));
    let x = 0;
    for (const frame of frames) {
      if (
        !frame.width ||
        !frame.height ||
        frame.width > 100_000 ||
        frame.height > 100_000
      ) {
        throw new Error(
          "Capture dimensions are out of range. Select a smaller visible element.",
        );
      }
      frame.x = x;
      x += frame.width + 32;
    }

    const restores: (() => void)[] = [];
    const holder = new Holder();
    try {
      return await this.run(request, {
        policy,
        roots,
        frames,
        document,
        started,
        warn,
        warnings,
        restores,
        holder,
      });
    } finally {
      holder.dispose();
      for (const restore of restores.reverse()) {
        try {
          restore();
        } catch {
          /* The element may have been removed by the page. */
        }
      }
    }
  }

  private async run(
    request: FrameRequest,
    context: RunContext,
  ): Promise<Conversion> {
    const { policy, roots, frames, document, started, warn, restores, holder } =
      context;
    const canvases = frames.map(({ element }) =>
      request.fullPage ? pageCanvas(element) : undefined,
    );
    if (canvases.some((canvas) => canvas?.approximate))
      warn("Some page canvas backgrounds may differ in Figma.");
    request.progress("Loading lazy images", 10);
    await primeImages(roots, policy, restores);
    request.progress("Extracting DOM and computed styles", 15);
    const analysis = await analyze({
      roots,
      fullPage: request.fullPage,
      policy,
      includeFields: Boolean(request.includeFields),
      shadowRootOf: request.shadowRoot ?? pageShadowRoot(),
      holder,
    });
    materialize(analysis, holder, warn);
    request.progress("Resolving assets and fonts", 30);
    const fonts: Scene["fonts"] = [];
    const converter = createFigmaConverter({
      fontLoader: createFontLoader(
        policy,
        document,
        fonts,
        analysis.bengaliFamilies,
      ),
      imageLoader: createImageLoader(policy),
      measureTextLines: (text) =>
        request.signal.aborted ? undefined : measureTextLines(text),
      classify(element, kind) {
        if (
          request.signal.aborted ||
          kind === "skip" ||
          analysis.skipped.has(element) ||
          !analysis.visited.has(element)
        )
          return "skip";
        if (analysis.raster.has(element) || analysis.frames.has(element))
          return "frame";
        if (
          kind === "text" &&
          (analysis.blurs.has(element) ||
            analysis.decorations.has(element) ||
            analysis.boxRaster.has(element) ||
            analysis.placeholders.has(element))
        )
          return "frame";
        return kind;
      },
      layout: request.autoLayout ? "auto" : "absolute",
      trace: true,
    });

    try {
      request.progress("Building Figma layers", 45);
      await pause();
      const allFrames = [
        ...frames,
        ...analysis.embedded.map((region) => ({
          element: region.element,
          width: region.width,
          height: region.height,
          name: region.name,
          x: 0,
          y: 0,
        })),
      ];
      const failures: string[] = [];
      const restoreWarn = collectConverterWarnings(failures);
      const result = await converter
        .convert({ frames: allFrames })
        .finally(restoreWarn);
      request.signal.throwIfAborted();
      if (failures.length)
        warn(
          `${failures.length} element(s) failed during conversion and were left out: ${failures[0]?.slice(0, 120)}`,
        );
      const nodes = result.document.nodeChanges;
      const byId = new Map(nodes.map((node) => [node.guid.localID, node]));
      request.progress("Optimizing layers", 75);
      const imageCache = new Map<string, Paint>();
      const backgrounds = new Map<string, Promise<Blob>>();
      const wrappers = nodes.slice(2, 2 + allFrames.length);
      for (const [index, wrapper] of wrappers.entries()) {
        if (wrapper.type !== "FRAME") continue;
        const paint = canvases[index]?.paint;
        wrapper.fillPaints = paint ? [paint] : [];
        if (index < frames.length && !request.fullPage)
          wrapper.frameMaskDisabled = true;
      }
      const generatedHosts = new Map<
        FrameNode,
        { element: Element; specs: Decoration[] }
      >();
      const stacking = new Map<Layer, number>();
      const glass: Extract<
        Layer,
        { type: "FRAME" | "ROUNDED_RECTANGLE" | "VECTOR" }
      >[] = [];
      const owners = new Map(
        wrappers.map((node, index) => [node.guid.localID, index]),
      );
      const hosts = new Map<Element, Map<Element, FrameNode>>();
      const embeddedHosts = new Set(
        analysis.embedded.map((region) => region.host),
      );
      const findOwner = (id: number) => {
        const path: number[] = [];
        let current: number | undefined = id;
        while (current !== undefined && !owners.has(current)) {
          path.push(current);
          current = byId.get(current)?.parentIndex?.guid.localID;
        }
        const owner = current === undefined ? undefined : owners.get(current);
        if (owner !== undefined)
          for (const guid of path) owners.set(guid, owner);
        return owner;
      };

      const own = new Map<Element, OwnLayer>();
      const ownGuid = new Map<Element, number>();
      const textNodes = new Set<Text>();
      const resolved: ResolvedEntry[] = [];
      const synthetic = new Map<Element, Set<string>>();
      const removed = new Set<number>();
      const rootRects = new Map<Element, DOMRect>();
      const rootRect = (root: Element) => {
        let rect = rootRects.get(root);
        if (!rect) {
          rect = root.getBoundingClientRect();
          rootRects.set(root, rect);
        }
        return rect;
      };
      let hiddenLayers = 0;
      const auditEnabled = request.audit !== false;
      let fillsBytes = 0;
      for (const entry of result.trace?.entries ?? []) {
        const scope = findOwner(entry.guid.localID);
        const root =
          scope === undefined ? undefined : allFrames[scope]?.element;
        const node = byId.get(entry.guid.localID);
        if (scope === undefined || !root || !node) continue;
        const hit = resolveDomPath(root, entry.domPath);
        if (!hit) continue;
        const element = hit.element;
        const css = getComputedStyle(element);
        if (entry.tag === "#text") {
          const text =
            hit.textIndex === undefined
              ? undefined
              : element.childNodes[hit.textIndex];
          if (
            analysis.leafHosts.has(element) ||
            analysis.rasterRoots.has(element)
          ) {
            // Fallback content the browser does not draw (textarea default, canvas
            // text), or text already inside a raster fallback.
            removed.add(node.guid.localID);
            continue;
          }
          if (text?.nodeType === Node.TEXT_NODE) textNodes.add(text as Text);
          // The parent frame already carries the element's opacity.
          if (node.parentIndex?.guid.localID === ownGuid.get(element))
            node.opacity = 1;
          if (analysis.hiddenSelf.has(element)) node.visible = false;
          shapeText(node, css, element, text ?? undefined);
        } else {
          const representation =
            entry.kind === "text"
              ? "text"
              : entry.kind === "vector"
                ? "vector"
                : entry.kind === "image"
                  ? "image"
                  : "native";
          own.set(element, { representation, kind: entry.kind });
          ownGuid.set(element, node.guid.localID);
          if (entry.kind === "text") shapeText(node, css, element);
          if (node.type !== "TEXT" && entry.domPath !== ":scope")
            node.name = layerName(element, node.name);
          if (analysis.hidden.has(element)) {
            node.visible = false;
            hiddenLayers++;
          }
          if (analysis.hiddenSelf.has(element)) {
            if (node.type === "TEXT") node.visible = false;
            else if ("fillPaints" in node) {
              node.fillPaints = [];
              if ("strokePaints" in node) node.strokePaints = [];
              if ("effects" in node) node.effects = [];
            }
          }
          const blend = analysis.blends.get(element);
          if (blend && blendModes[blend]) node.blendMode = blendModes[blend];
          else if (blend)
            warn(`The ${blend} blend mode has no Figma equivalent.`);
        }
        if (auditEnabled)
          resolved.push({
            guid: entry.guid.localID,
            kind: entry.kind,
            tag: entry.tag,
            rect: entry.rect,
            scope,
            root: entry.domPath === ":scope",
            selector: () => describeElement(element),
            exempt:
              css.position === "fixed" ||
              entry.tag === "#text" ||
              outside(entry.rect, rootRect(root)),
          });
        if (entry.tag === "#text") continue;
        if (analysis.decorations.size && css.position !== "static") {
          const z = Number(css.zIndex);
          stacking.set(node, z < 0 ? z : z > 0 ? z + 1 : 1);
        }
        if (
          node.type === "FRAME" ||
          node.type === "ROUNDED_RECTANGLE" ||
          node.type === "VECTOR" ||
          node.type === "TEXT"
        ) {
          const effects = analysis.blurs.get(element);
          const hasBackdrop = effects?.some(
            (effect) => effect.type === "BACKGROUND_BLUR",
          );
          if (hasBackdrop && node.type !== "TEXT") glass.push(node);
          if (
            effects?.length ||
            node.effects?.some(
              (effect) =>
                effect.type === "FOREGROUND_BLUR" ||
                effect.type === "BACKGROUND_BLUR",
            )
          ) {
            node.effects = [
              ...(node.effects ?? []).filter(
                (effect) =>
                  effect.type !== "FOREGROUND_BLUR" &&
                  effect.type !== "BACKGROUND_BLUR",
              ),
              ...(effects ?? []),
            ];
            if (
              node.type === "FRAME" &&
              (hasBackdrop ||
                (effects?.length && node.effects.length === effects.length))
            ) {
              const [paint, other] = node.fillPaints ?? [];
              // Figit adds a white carrier with alpha and opacity both set to 1%.
              // Own CSS solid fills have a separate opacity and full color alpha.
              if (
                !other &&
                paint?.type === "SOLID" &&
                paint.opacity === 0.01 &&
                paint.color.a === 0.01
              )
                node.fillPaints = [];
            }
          }
        }
        if (node.type !== "FRAME") continue;
        independentBorders(node, css);
        // Scroll containers, `overflow: clip` and the like all cut off their content.
        // The root element's overflow belongs to the viewport, not to its box.
        if (
          (css.overflowX !== "visible" || css.overflowY !== "visible") &&
          element.localName !== "body" &&
          element.localName !== "html"
        )
          node.frameMaskDisabled = false;
        const generated = analysis.decorations.get(element);
        if (generated) generatedHosts.set(node, { element, specs: generated });

        if (embeddedHosts.has(element)) {
          let scopeHosts = hosts.get(root);
          if (!scopeHosts) {
            scopeHosts = new Map();
            hosts.set(root, scopeHosts);
          }
          scopeHosts.set(element, node);
        }
        const label = analysis.placeholders.get(element);
        if (label) {
          node.name = label;
          if (!node.fillPaints?.length) {
            const fill = solidPaint("rgb(243, 244, 246)");
            if (fill) node.fillPaints = [fill];
          }
        }
        const raster = analysis.raster.get(element);
        const box = analysis.boxRaster.get(element);
        const urls = analysis.background.get(element) ?? [];
        const canvas = element === root && canvases[scope];
        const wrapper = wrappers[scope];
        if (
          canvas &&
          canvas.propagate &&
          wrapper?.type === "FRAME" &&
          !raster
        ) {
          // The body background paints the page canvas once, including the margin.
          wrapper.fillPaints = node.fillPaints ?? [];
          node.fillPaints = [];
        }
        if (!raster && !box && !urls.length) continue;
        const paints: Paint[] = [];
        const size = css.backgroundSize;
        for (const source of [...urls].reverse()) {
          try {
            let asset = backgrounds.get(source);
            if (!asset) {
              asset = readPageResource(source, policy).then(checkedImage);
              backgrounds.set(source, asset);
              const blob = await asset;
              fillsBytes += blob.size;
              if (fillsBytes > 24 * 1024 * 1024) {
                backgrounds.delete(source);
                throw new Error("Image budget exceeded.");
              }
            }
            const blob = await asset;
            paints.push(
              await imagePaint(
                blob,
                size === "contain"
                  ? "FIT"
                  : size === "cover"
                    ? "FILL"
                    : "STRETCH",
                result.document,
                imageCache,
              ),
            );
          } catch {
            policy.signal.throwIfAborted();
            warn(
              "A CSS background image was unavailable offline or could not be embedded.",
            );
          }
        }
        if (box) {
          try {
            node.fillPaints = [
              await imagePaint(
                box.blob,
                "STRETCH",
                result.document,
                imageCache,
              ),
            ];
            if (box.border) {
              node.strokePaints = [];
              node.strokeWeight = 0;
            }
          } catch {
            warn("A CSS background could not be embedded.");
          }
        }
        if (raster) {
          try {
            const replace = analysis.rasterRoots.has(element);
            const fit = css.objectFit;
            const prepared = analysis.stretch.has(element);
            const paint = await imagePaint(
              raster,
              prepared || replace
                ? "STRETCH"
                : fit === "cover"
                  ? "FILL"
                  : fit === "contain"
                    ? "FIT"
                    : "STRETCH",
              result.document,
              imageCache,
            );
            if (replace) {
              node.fillPaints = [paint];
              node.strokePaints = [];
              node.strokeWeight = 0;
            } else paints.push(paint);
          } catch {
            warn("A canvas, video or image fallback could not be embedded.");
          }
        }
        const target =
          canvas && canvas.propagate && wrapper?.type === "FRAME" && !raster
            ? wrapper
            : node;
        if (paints.length)
          target.fillPaints = [...(target.fillPaints ?? []), ...paints];
        request.signal.throwIfAborted();
      }
      for (const node of glass)
        if (
          !node.fillPaints?.some(
            (paint) =>
              paint.visible !== false &&
              paint.opacity > 0 &&
              (paint.type !== "SOLID" || paint.color.a > 0),
          )
        )
          node.fillPaints = [glassFill];
      if (generatedHosts.size) {
        const children = new Map<number, Layer[]>();
        for (const node of nodes) {
          const id = node.parentIndex?.guid.localID;
          if (id === undefined) continue;
          const siblings = children.get(id) ?? [];
          siblings.push(node);
          children.set(id, siblings);
        }
        let nextId = nodes.reduce(
          (id, node) => Math.max(id, node.guid.localID),
          0,
        );
        for (const [host, { element, specs }] of generatedHosts) {
          request.signal.throwIfAborted();
          const siblings = children.get(host.guid.localID) ?? [];
          if (specs.some(({ zIndex }) => zIndex !== undefined && zIndex !== 0))
            siblings.sort(
              (a, b) => (stacking.get(a) ?? 0) - (stacking.get(b) ?? 0),
            );
          for (const { zIndex, raster, ...spec } of specs) {
            const layer: FrameNode = {
              ...spec,
              guid: { sessionID: host.guid.sessionID, localID: ++nextId },
              parentIndex: { guid: host.guid, position: "" },
              phase: "CREATED",
              type: "FRAME",
              visible: true,
              blendMode: "PASS_THROUGH",
              frameMaskDisabled: true,
              strokeAlign: "INSIDE",
              stackMode: "NONE",
              stackPositioning: "ABSOLUTE",
            };
            if (raster) {
              try {
                layer.fillPaints = [
                  await imagePaint(
                    raster,
                    "STRETCH",
                    result.document,
                    imageCache,
                  ),
                ];
                request.signal.throwIfAborted();
              } catch (error) {
                request.signal.throwIfAborted();
                warn(
                  `A generated blur could not be embedded (${String(error).slice(0, 100)}).`,
                );
                continue;
              }
            }
            const foreground = layer.effects?.filter(
              (effect) => effect.type === "FOREGROUND_BLUR",
            );
            const shadows = layer.effects?.filter(
              (effect) => effect.type === "DROP_SHADOW",
            );
            nodes.push(layer);
            if (foreground?.length && shadows?.length) {
              // CSS filters the shape and its box shadow together.
              nodes.push({
                ...layer,
                name: "Glow shape",
                guid: { sessionID: host.guid.sessionID, localID: ++nextId },
                parentIndex: { guid: layer.guid, position: "0" },
                transform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 },
                frameMaskDisabled: false,
                opacity: 1,
                effects: shadows,
              });
              layer.fillPaints = [];
              layer.strokePaints = [];
              layer.strokeWeight = 0;
              layer.effects = foreground;
            }
            const order =
              zIndex === undefined ? 1 : zIndex < 0 ? zIndex : zIndex + 1;
            stacking.set(layer, order);
            const index = siblings.findIndex((sibling) => {
              const other = stacking.get(sibling) ?? 0;
              return (
                other > order || (other === order && spec.name === "::before")
              );
            });
            siblings.splice(index < 0 ? siblings.length : index, 0, layer);
            if (spec.name === "::before" || spec.name === "::after") {
              const names = synthetic.get(element) ?? new Set<string>();
              names.add(spec.name);
              synthetic.set(element, names);
            }
          }
          for (const [index, child] of siblings.entries())
            if (child.parentIndex) child.parentIndex.position = String(index);
        }
      }
      const embeddedByGuid = new Map(
        analysis.embedded.flatMap((region, index) => {
          const wrapper = wrappers[frames.length + index];
          return wrapper ? [[wrapper.guid.localID, region] as const] : [];
        }),
      );
      const positions = new Map<number, number>();
      const grafted = new Set<Embed>();
      for (const node of nodes) {
        const parent = node.parentIndex?.guid.localID;
        if (parent === undefined) continue;
        const region = embeddedByGuid.get(parent);
        if (!region) continue;
        const host = hosts.get(region.owner)?.get(region.host);
        if (!host) {
          warn("Some embedded content could not be placed in its host frame.");
          continue;
        }
        grafted.add(region);
        const position = (positions.get(host.guid.localID) ?? 0) + 1;
        positions.set(host.guid.localID, position);
        node.parentIndex = {
          guid: host.guid,
          position: `z${position.toString().padStart(6, "0")}`,
        };
        if (node.transform) {
          node.transform.m02 = region.x;
          node.transform.m12 = region.y;
        }
        if (
          "stackPositioning" in node ||
          node.type === "FRAME" ||
          node.type === "TEXT"
        ) {
          Object.assign(node, { stackPositioning: "ABSOLUTE" });
        }
        if (region.host.localName === "iframe") host.frameMaskDisabled = false;
      }
      for (const region of grafted)
        if (region.synthetic) {
          const set = synthetic.get(region.host) ?? new Set<string>();
          set.add(region.synthetic);
          synthetic.set(region.host, set);
        }
      const remainingParents = new Set(
        nodes.flatMap((node) =>
          node.parentIndex ? [node.parentIndex.guid.localID] : [],
        ),
      );
      result.document.nodeChanges = nodes.filter(
        (node) =>
          !removed.has(node.guid.localID) &&
          (!embeddedByGuid.has(node.guid.localID) ||
            remainingParents.has(node.guid.localID)),
      );
      const layers = result.document.nodeChanges;
      for (const node of layers) {
        if (node.parentIndex && /^\d+$/.test(node.parentIndex.position)) {
          node.parentIndex.position = node.parentIndex.position.padStart(
            8,
            "0",
          );
        }
      }
      validateLayers(layers);
      if (layers.length <= 2 + frames.length)
        throw new Error("No visible editable content could be captured.");
      const imageIndices = new Set<number>();
      for (const layer of layers) {
        if (!("fillPaints" in layer)) continue;
        for (const paint of layer.fillPaints ?? []) {
          if (paint.type === "IMAGE" && paint.image?.dataBlob !== undefined)
            imageIndices.add(paint.image.dataBlob);
        }
      }
      let audit: CoverageReport | undefined;
      if (auditEnabled) {
        request.progress("Auditing coverage", 85);
        const auditStarted = performance.now();
        const records = await auditDocument({
          scopes: [
            ...frames.map((frame) => frame.element),
            ...analysis.embedded
              .filter((region) => !region.synthetic)
              .map((region) => region.element),
          ],
          style: (element) => getComputedStyle(element),
          pseudo: (element, which) => getComputedStyle(element, which),
          own,
          textNodes,
          synthetic,
          rasterRoots: analysis.rasterRoots,
          placeholders: new Set(analysis.placeholders.keys()),
          embedded: new Set(
            analysis.embedded
              .filter((region) => !region.synthetic && grafted.has(region))
              .map((region) => region.host),
          ),
          hidden: analysis.hidden,
          reasons: analysis.reasons,
          signal: request.signal,
        });
        const layerBoxes = new Map(
          layers.map((layer) => [
            layer.guid.localID,
            {
              parent: layer.parentIndex?.guid.localID,
              size: layer.size,
              transform: layer.transform,
            },
          ]),
        );
        audit = buildReport(records, compareTrace(resolved, layerBoxes));
        audit.durationMs = Math.round(performance.now() - auditStarted);
        for (const message of coverageWarnings(audit)) warn(message);
      }
      for (const message of summaryWarnings(analysis, hiddenLayers))
        warn(message);
      const assetBytes = [...imageIndices].reduce(
        (sum, index) => sum + (result.document.blobs[index]?.bytes.length ?? 0),
        0,
      );
      const scene = sceneSchema.parse({
        title: frames[0]?.title || "Webpage",
        created: new Date().toISOString(),
        frames: frames.map(({ name, width, height, x, y }) => ({
          name,
          width,
          height,
          x,
          y,
        })),
        fonts: fonts.slice(0, 512),
        warnings: [...context.warnings],
        counts: {
          elements: analysis.elements,
          layers: layers.length,
          assets: imageIndices.size,
          assetBytes,
        },
        durationMs: Math.round(performance.now() - started),
        coverage: audit ? summarize(audit) : undefined,
      });
      return { scene, document: result.document, audit };
    } finally {
      converter.clearCache();
    }
  }
}

function collectConverterWarnings(failures: string[]) {
  const original = console.warn;
  const intercept = (...args: unknown[]) => {
    if (
      typeof args[0] === "string" &&
      args[0].startsWith("Failed to process node")
    ) {
      const error = args[1];
      failures.push(error instanceof Error ? error.message : String(error));
    } else original.apply(console, args);
  };
  try {
    Reflect.set(console, "warn", intercept);
  } catch {
    // Firefox's isolated content console may be read-only.
  }
  return () => {
    if (console.warn === intercept) Reflect.set(console, "warn", original);
  };
}

/** Per-side border widths: Figma strokes can differ per side. */
function independentBorders(node: FrameNode, css: CSSStyleDeclaration) {
  if (!node.strokePaints?.length) return;
  const sides = [
    css.borderTopWidth,
    css.borderRightWidth,
    css.borderBottomWidth,
    css.borderLeftWidth,
  ].map((value) => Number.parseFloat(value) || 0);
  if (sides.every((value) => value === sides[0])) return;
  const [top = 0, right = 0, bottom = 0, left = 0] = sides;
  Object.assign(node, {
    borderStrokeWeightsIndependent: true,
    borderTopWeight: top,
    borderRightWeight: right,
    borderBottomWeight: bottom,
    borderLeftWeight: left,
    strokeWeight: Math.max(top, right, bottom, left),
  });
}

/** True when a box lies completely outside the capture root (positioned off-screen). */
function outside(
  box: { x: number; y: number; width: number; height: number },
  root: DOMRect,
) {
  return (
    box.x + box.width < root.left - 1 ||
    box.x > root.right + 1 ||
    box.y + box.height < root.top - 1 ||
    box.y > root.bottom + 1
  );
}

function summaryWarnings(analysis: Analysis, hiddenLayers: number) {
  const messages: string[] = [];
  const { notes } = analysis;
  if (hiddenLayers)
    messages.push(
      `${hiddenLayers} element(s) with opacity 0 were kept as hidden layers. If a script or animation shows them in a browser, turn them on in Figma.`,
    );
  if (notes.masked)
    messages.push(
      `${notes.masked} sensitive field(s) were replaced with bullets. Their values were not copied.`,
    );
  if (notes.placeholders)
    messages.push(
      `${notes.placeholders} embedded item(s) could not be read (cross-origin frames, plugins) and became labelled placeholders.`,
    );
  if (notes.unloadedImages)
    messages.push(
      `${notes.unloadedImages} image(s) were unavailable and became labelled placeholders.`,
    );
  if (notes.complexSvg)
    messages.push(`${notes.complexSvg} complex SVG(s) were drawn as images.`);
  return messages;
}

/** Text-level corrections after the converter built a TEXT layer. */
function shapeText(
  node: Layer,
  css: CSSStyleDeclaration,
  element: Element,
  text?: Node,
) {
  if (node.type !== "TEXT" || !node.size) return;
  const clamp = Number.parseInt(css.getPropertyValue("-webkit-line-clamp"), 10);
  const clamped =
    Number.isFinite(clamp) && clamp > 0 && css.overflowY !== "visible";
  const ellipsis =
    css.textOverflow === "ellipsis" &&
    css.overflowX !== "visible" &&
    css.whiteSpace.startsWith("no");
  const normal = css.lineHeight === "normal";
  if (!normal && !clamped && !ellipsis) return;
  // The browser's own line count, from where its line boxes sit.
  const range = element.ownerDocument.createRange();
  range.selectNodeContents(text ?? element);
  const tops = new Set<number>();
  for (const rect of range.getClientRects())
    if (rect.width > 0) tops.add(Math.round(rect.top));
  const lines = Math.max(1, tops.size);
  const declared = Number.parseFloat(css.lineHeight);
  const perLine = !normal && declared > 0 ? declared : node.size.y / lines;
  // `line-height: normal` is the font's own spacing, not the converter's estimate.
  if (normal && node.textAutoResize !== "HEIGHT")
    node.lineHeight = { value: perLine, units: "PIXELS" };
  if (!(ellipsis || clamped)) return;
  // Fit the layer to its container so Figma truncates where the browser did.
  const px = (value: string) => Number.parseFloat(value) || 0;
  const available =
    element.clientWidth - px(css.paddingLeft) - px(css.paddingRight);
  if (available > 0 && node.size.x > available) node.size.x = available;
  if (clamped && lines > clamp) node.size.y = perLine * clamp;
  Object.assign(node, {
    textTruncation: "ENDING",
    ...(clamped ? { maxLines: clamp } : {}),
  });
}

/**
 * Lays out every synthetic text item, then registers it as an embedded region
 * so the converter turns it into an editable text layer inside its host.
 */
function materialize(
  analysis: Analysis,
  holder: Holder,
  warn: (message: string) => void,
) {
  const pending = analysis.specs.map((spec) => ({
    spec,
    element: holder.add(spec.host.ownerDocument, spec),
  }));
  // One layout pass: all elements are inserted before any is measured.
  const measured = pending.map(({ spec, element }) => ({
    spec,
    element,
    rect: element.getBoundingClientRect(),
    host: spec.host.getBoundingClientRect(),
  }));
  for (const { spec, element, rect, host } of measured) {
    if (rect.width <= 0 || rect.height <= 0) continue;
    const size = { width: rect.width, height: rect.height };
    const position = spec.place(size, host);
    if (![position.x, position.y].every(Number.isFinite)) {
      warn("Some generated text could not be positioned.");
      continue;
    }
    analysis.visited.add(element);
    analysis.frames.add(spec.host);
    analysis.embedded.push({
      element,
      host: spec.host,
      owner: spec.scope,
      width: Math.ceil(rect.width),
      height: Math.ceil(rect.height),
      x: position.x,
      y: position.y,
      name: spec.name,
      synthetic: spec.id,
    });
    const box = spec.box;
    if (box) {
      const width = box.width ?? size.width + box.left + box.right;
      const height = box.height ?? size.height + box.top + box.bottom;
      const fill = box.fill ? solidPaint(box.fill) : undefined;
      const stroke = box.stroke ? solidPaint(box.stroke) : undefined;
      const layer: Decoration = {
        name: spec.id,
        size: { x: width, y: height },
        transform: {
          m00: 1,
          m01: 0,
          m02: position.x - box.left,
          m10: 0,
          m11: 1,
          m12: position.y - box.top,
        },
        opacity: box.opacity,
        fillPaints: fill ? [fill] : [],
        strokePaints: stroke ? [stroke] : [],
        strokeWeight: box.strokeWeight,
        cornerRadius: Math.min(box.radius, width / 2, height / 2),
        effects: [],
      };
      const list = analysis.decorations.get(spec.host) ?? [];
      list.push(layer);
      analysis.decorations.set(spec.host, list);
    }
  }
}
