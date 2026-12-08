import { createFigmaConverter, type FigmaClipboard } from "@figit/dom-to-figma";
import { encodeFigmaData } from "@figit/fig-kiwi";
import { toHex } from "./bytes";
import { hash as digest } from "./hash";
import { validateLayers } from "./clipboard";
import { decoration, pageCanvas, readBlur, type Layer } from "./fidelity";
import {
  canvasBlob,
  checkedImage,
  createFontLoader,
  createImageLoader,
  cssUrls,
  loadImage,
  rasterizeSvg,
  readPageResource,
  type ResourcePolicy,
} from "./resources";
import { isCanvas, isImage, isSvgRoot, isVideo } from "./dom";
import {
  captureBounds,
  elementName,
  maxCaptureBytes,
  maxElements,
  sceneSchema,
  type Capture,
  type Scene,
} from "./scene";

export { clipboardHtml } from "./clipboard";
export {
  cssUrls,
  canvasBlob,
  discoverFonts,
  readPageResource,
  readBounded,
} from "./resources";
export type { Capture, Scene } from "./scene";

type FrameRequest = {
  roots: Element[];
  fullPage: boolean;
  autoLayout: boolean;
  /**
   * Include form controls. Live-page capture hides them as private fields.
   * Trusted offline imports of local HTML files set this to render them.
   */
  includeFields?: boolean;
  progress: (stage: string, percent: number) => void;
} & Omit<ResourcePolicy, "warn">;

type Embed = {
  element: Element;
  host: Element;
  owner: Element;
  width: number;
  height: number;
  x: number;
  y: number;
  name: string;
};

type FrameNode = Extract<
  FigmaClipboard["nodeChanges"][number],
  { type: "FRAME" }
>;
type Paint = NonNullable<FrameNode["fillPaints"]>[number];
const privateFields =
  "input,textarea,select,[contenteditable]:not([contenteditable=false])";

const pause = () => new Promise<void>((resolve) => setTimeout(resolve));
const defaultYield = 120;

function renderedText(element: Element) {
  return Array.from(element.childNodes)
    .filter((node) => node.nodeType === Node.TEXT_NODE)
    .map((node) => node.textContent)
    .join("");
}

async function analyze(
  roots: Element[],
  policy: ResourcePolicy,
  hiddenFields: string,
) {
  const background = new Map<Element, string[]>();
  const raster = new Map<Element, Blob>();
  const blurs = new Map<Element, ReturnType<typeof readBlur>>();
  const decorations = new Map<
    Element,
    NonNullable<ReturnType<typeof decoration>>[]
  >();
  const rasterizeChildren = new WeakSet<Element>();
  const responsiveImages = new Map<string, Promise<Blob>>();
  const bengaliFamilies = new Set<string>();
  const skipped = new WeakSet<Element>();
  let elements = 0;
  // Elements that are present but not drawn. Hidden-by-opacity content is
  // usually something a script or animation reveals, so it is worth counting.
  let invisible = 0;
  let totalRaster = 0;
  const embedded: Embed[] = [];
  const scopes = [...roots];
  function addEmbed(element: Element, host: Element, owner: Element) {
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    if (embedded.length >= 64) {
      policy.warn("The embedded content limit was reached.");
      return;
    }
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
  for (const root of scopes) {
    const pending: { element: Element; level: number }[] = [
      { element: root, level: 0 },
    ];
    while (pending.length) {
      policy.signal.throwIfAborted();
      if (++elements > maxElements)
        throw new Error(
          "This page is too large. Select a smaller region or element.",
        );
      if (elements % defaultYield === 0) await pause();
      const { element, level } = pending.pop()!;
      if (level > 300)
        throw new Error(
          "This page contains very deeply nested elements. Select a smaller element.",
        );
      const tag = element.localName;
      if (
        element.matches(
          `[data-snowyshot-host],${hiddenFields}script,style,head,template,noscript`,
        )
      ) {
        skipped.add(element);
        continue;
      }
      const css = getComputedStyle(element);
      if (css.display === "none" || css.opacity === "0") {
        skipped.add(element);
        if (css.display !== "none") invisible++;
        continue;
      }
      if (css.visibility === "hidden") {
        skipped.add(element);
        invisible++;
        if (element.children.length)
          policy.warn(
            "A hidden subtree may contain explicitly visible descendants.",
          );
        continue;
      }
      if (element.shadowRoot) {
        for (const child of Array.from(element.shadowRoot.children).slice(
          0,
          64,
        ))
          addEmbed(child, element, root);
        if (
          Array.from(element.shadowRoot.childNodes).some(
            (node) =>
              node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
          )
        ) {
          policy.warn("Unwrapped text in an open shadow root was omitted.");
        }
      } else if (tag.includes("-") && !element.childNodes.length) {
        policy.warn("A custom element may contain a closed shadow tree.");
      }
      if (tag === "iframe" || tag === "frame") {
        const frameDocument = (element as HTMLIFrameElement).contentDocument;
        if (frameDocument?.body) addEmbed(frameDocument.body, element, root);
        else policy.warn("An inaccessible embedded frame was omitted.");
      }
      if (
        css.maskImage !== "none" ||
        css.clipPath !== "none" ||
        css.mixBlendMode !== "normal"
      ) {
        policy.warn(
          "Some masks, clip paths, or blend modes may differ from the browser.",
        );
      }
      const effects = readBlur(css, policy.warn);
      if (effects.length) blurs.set(element, effects);
      const generated = (["::before", "::after"] as const).flatMap((pseudo) => {
        const layer = decoration(element, css, pseudo, policy.warn);
        return layer ? [layer] : [];
      });
      if (generated.length) decorations.set(element, generated);
      if (/[\u0980-\u09ff]/u.test(renderedText(element))) {
        bengaliFamilies.add(
          (css.fontFamily.split(",")[0] ?? "")
            .replaceAll(/['"]/g, "")
            .trim()
            .toLowerCase(),
        );
      }
      if (css.backgroundImage.includes("url(")) {
        background.set(
          element,
          cssUrls(css.backgroundImage, element.baseURI).slice(0, 6),
        );
        if (
          !["center", "50% 50%"].includes(css.backgroundPosition) ||
          css.backgroundRepeat !== "no-repeat"
        ) {
          policy.warn(
            "CSS background image positioning and repetition are approximated.",
          );
        }
      }
      if (
        isImage(element) &&
        element.currentSrc &&
        element.currentSrc !== element.src
      ) {
        // Upstream caches by fallback .src. Different responsive candidates of
        // the same fallback need separate fills to reflect currentSrc.
        try {
          let image = responsiveImages.get(element.currentSrc);
          if (!image) {
            image = loadImage(element, policy);
            responsiveImages.set(element.currentSrc, image);
            const blob = await image;
            totalRaster += blob.size;
            if (blob.size > 8 * 1024 * 1024 || totalRaster > 12 * 1024 * 1024) {
              responsiveImages.delete(element.currentSrc);
              throw new Error("Responsive image budget exceeded.");
            }
          }
          raster.set(element, await image);
        } catch {
          policy.warn(
            "A browser-selected responsive image could not be embedded.",
          );
        }
      }
      if (
        isSvgRoot(element) &&
        element.querySelector("use,filter,mask,foreignObject")
      ) {
        try {
          const blob = await rasterizeSvg(element, css);
          totalRaster += blob.size;
          if (blob.size > 8 * 1024 * 1024 || totalRaster > 12 * 1024 * 1024)
            throw new Error("SVG raster budget exceeded.");
          raster.set(element, blob);
          rasterizeChildren.add(element);
          policy.warn("A complex SVG was rasterized.");
          continue;
        } catch {
          policy.warn("Complex SVG features may differ in Figma.");
        }
      }
      if (isCanvas(element) || isVideo(element)) {
        try {
          const blob = isCanvas(element)
            ? await canvasBlob(element, element.width, element.height)
            : await canvasBlob(
                element,
                element.videoWidth,
                element.videoHeight,
              );
          totalRaster += blob.size;
          if (blob.size > 8 * 1024 * 1024 || totalRaster > 12 * 1024 * 1024)
            throw new Error("Raster budget exceeded.");
          raster.set(element, blob);
        } catch {
          policy.warn("A canvas or video frame could not be rasterized.");
        }
      }
      if (element.children.length > maxElements - elements)
        throw new Error("This page has too many elements.");
      for (let i = element.children.length - 1; i >= 0; i--) {
        const child = element.children.item(i);
        if (child) pending.push({ element: child, level: level + 1 });
      }
    }
  }
  if (invisible)
    policy.warn(
      `${invisible} element(s) with opacity 0 or hidden visibility were skipped. If a script or animation shows them in a browser, they are missing from the import.`,
    );
  return {
    elements,
    background,
    raster,
    blurs,
    decorations,
    rasterizeChildren,
    skipped,
    bengaliFamilies,
    embedded,
  };
}

async function imagePaint(
  blob: Blob,
  scale: "FILL" | "FIT" | "STRETCH",
  document: FigmaClipboard,
  cache: Map<string, Paint>,
): Promise<Paint> {
  const bytes = await blob.arrayBuffer();
  const hash = await digest("SHA-1", new Uint8Array(bytes));
  const key = toHex(hash);
  const found = cache.get(key);
  if (found) return { ...found, imageScaleMode: scale } as Paint;
  const dataBlob = document.blobs.length;
  document.blobs.push({ bytes: Array.from(new Uint8Array(bytes)) });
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

/**
 * The normalized, encoder-independent conversion result. Both the clipboard
 * exporter (`capture`) and native importers (the Figma plugin) consume it.
 */
export interface Conversion {
  scene: Scene;
  document: FigmaClipboard;
}

export class SnowyEngine {
  /** Converts a live DOM selection and encodes it for the Figma clipboard. */
  async capture(request: FrameRequest): Promise<Capture> {
    const { scene, document } = await this.convert(request);
    request.progress("Encoding clipboard", 90);
    await pause();
    request.signal.throwIfAborted();
    const bytes = new Uint8Array(encodeFigmaData(document).figBytes);
    if (bytes.length > maxCaptureBytes)
      throw new Error("Figma capture is too large. Select fewer elements.");
    request.progress("Ready to copy", 100);
    return { scene, bytes };
  }

  /**
   * Runs the single conversion pipeline and returns the validated node
   * document without encoding it. This is the engine's only conversion path.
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
      name: request.fullPage
        ? (document.title.trim() || "Webpage").slice(0, 200)
        : elementName(element),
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

    const canvases = frames.map(({ element }) =>
      request.fullPage ? pageCanvas(element) : undefined,
    );
    if (canvases.some((canvas) => canvas?.approximate))
      warn("Some page canvas backgrounds may differ in Figma.");
    request.progress("Extracting DOM and computed styles", 15);
    const hiddenFields = request.includeFields ? "" : `${privateFields},`;
    const analysis = await analyze(roots, policy, hiddenFields);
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
      classify(element, kind) {
        if (
          request.signal.aborted ||
          analysis.skipped.has(element) ||
          (!request.includeFields && element.matches(privateFields))
        )
          return "skip";
        if (element.parentElement?.closest("svg")) {
          for (
            let parent: Element | null = element.parentElement;
            parent;
            parent = parent.parentElement
          ) {
            if (analysis.rasterizeChildren.has(parent)) return "skip";
            if (parent.localName === "svg") break;
          }
        }
        if (analysis.raster.has(element) && element.localName === "img")
          return "frame";
        if (
          kind === "text" &&
          (analysis.blurs.has(element) || analysis.decorations.has(element))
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
      const result = await converter.convert({ frames: allFrames });
      request.signal.throwIfAborted();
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
      }
      const generatedHosts = new Map<
        FrameNode,
        NonNullable<ReturnType<typeof decoration>>[]
      >();
      const stacking = new Map<Layer, number>();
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
        while (
          current !== undefined &&
          !owners.has(current) &&
          path.length < 305
        ) {
          path.push(current);
          current = byId.get(current)?.parentIndex?.guid.localID;
        }
        const owner = current === undefined ? undefined : owners.get(current);
        if (owner !== undefined)
          for (const guid of path) owners.set(guid, owner);
        return owner;
      };
      let fillsBytes = 0;
      for (const entry of result.trace?.entries ?? []) {
        if (
          entry.tag === "#text" ||
          (!analysis.background.size &&
            !analysis.raster.size &&
            !embeddedHosts.size &&
            !analysis.blurs.size &&
            !analysis.decorations.size &&
            !canvases.some((canvas) => canvas?.propagate))
        )
          continue;
        const owner = findOwner(entry.guid.localID);
        if (owner === undefined) continue;
        const root = allFrames[owner]?.element;
        const node = byId.get(entry.guid.localID);
        if (!root || !node) continue;
        let element: Element | null;
        try {
          element =
            entry.domPath === ":scope"
              ? root
              : root.querySelector(entry.domPath);
        } catch {
          continue;
        }
        if (!element) continue;
        if (analysis.decorations.size) {
          const css = getComputedStyle(element);
          const z = Number(css.zIndex);
          if (css.position !== "static")
            stacking.set(node, z < 0 ? 1 : z > 0 ? 3 : 2);
        }
        if (
          node.type === "FRAME" ||
          node.type === "ROUNDED_RECTANGLE" ||
          node.type === "VECTOR" ||
          node.type === "TEXT"
        ) {
          const effects = analysis.blurs.get(element);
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
          }
        }
        if (node.type !== "FRAME") continue;
        const generated = analysis.decorations.get(element);
        if (generated) generatedHosts.set(node, generated);

        if (embeddedHosts.has(element)) {
          let scope = hosts.get(root);
          if (!scope) {
            scope = new Map();
            hosts.set(root, scope);
          }
          scope.set(element, node);
        }
        const raster = analysis.raster.get(element);
        const urls = analysis.background.get(element) ?? [];
        const canvas = element === root && canvases[owner];
        const wrapper = wrappers[owner];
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
        if (!raster && !urls.length) continue;
        const paints: Paint[] = [];
        const size = getComputedStyle(element).backgroundSize;
        for (const source of [...urls].reverse()) {
          try {
            let asset = backgrounds.get(source);
            if (!asset) {
              asset = readPageResource(source, policy).then(checkedImage);
              backgrounds.set(source, asset);
              const blob = await asset;
              fillsBytes += blob.size;
              if (fillsBytes > 10 * 1024 * 1024) {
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
            warn(
              "A CSS background image was unavailable offline or could not be embedded.",
            );
          }
        }
        if (raster) {
          try {
            paints.push(
              await imagePaint(
                raster,
                getComputedStyle(element).objectFit === "cover"
                  ? "FILL"
                  : getComputedStyle(element).objectFit === "contain"
                    ? "FIT"
                    : "STRETCH",
                result.document,
                imageCache,
              ),
            );
          } catch {
            warn("A canvas or video frame could not be embedded.");
          }
        }
        const target =
          canvas && canvas.propagate && wrapper?.type === "FRAME" && !raster
            ? wrapper
            : node;
        target.fillPaints = [...(target.fillPaints ?? []), ...paints];
        request.signal.throwIfAborted();
      }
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
        for (const [host, specs] of generatedHosts) {
          request.signal.throwIfAborted();
          const siblings = children.get(host.guid.localID) ?? [];
          for (const { behind, ...spec } of specs) {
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
            const boundary = behind ? 0 : spec.name === "::before" ? 2 : 3;
            const index = siblings.findIndex(
              (sibling) => (stacking.get(sibling) ?? 0) >= boundary,
            );
            siblings.splice(index < 0 ? siblings.length : index, 0, layer);
            nodes.push(layer);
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
        const position = (positions.get(host.guid.localID) ?? 0) + 1;
        positions.set(host.guid.localID, position);
        node.parentIndex = {
          guid: host.guid,
          position: `z${position.toString().padStart(3, "0")}`,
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
      const remainingParents = new Set(
        nodes.flatMap((node) =>
          node.parentIndex ? [node.parentIndex.guid.localID] : [],
        ),
      );
      result.document.nodeChanges = nodes.filter(
        (node) =>
          !embeddedByGuid.has(node.guid.localID) ||
          remainingParents.has(node.guid.localID),
      );
      const layers = result.document.nodeChanges;
      for (const node of nodes) {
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
      const assetBytes = [...imageIndices].reduce(
        (sum, index) => sum + (result.document.blobs[index]?.bytes.length ?? 0),
        0,
      );
      const scene = sceneSchema.parse({
        title: frames[0]?.name || "Webpage",
        created: new Date().toISOString(),
        frames: frames.map(({ name, width, height, x, y }) => ({
          name,
          width,
          height,
          x,
          y,
        })),
        fonts: fonts.slice(0, 512),
        warnings: [...warnings],
        counts: {
          elements: analysis.elements,
          layers: layers.length,
          assets: imageIndices.size,
          assetBytes,
        },
        durationMs: Math.round(performance.now() - started),
      });
      return { scene, document: result.document };
    } finally {
      converter.clearCache();
    }
  }
}
