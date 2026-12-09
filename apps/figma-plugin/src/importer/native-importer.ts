import type {
  NativeBundle,
  NativeFrameNode,
  NativeNode,
  NativeTextNode,
} from "@snowyshot/engine/native";
import type {
  ImportOptions,
  ImportStage,
  ImportSummary,
} from "../shared/messages";
import { settleWithin } from "../shared/async";
import { ImportCancelled } from "./cancel";
import { FontManager, type FontFace } from "./font-manager";
import { toBlendMode, toEffects, toPaints } from "./paint-writer";
import { placeRoots } from "./placement";
import { applyDesignSystem } from "./style-writer";
import { Tracker } from "./rollback";

export { ImportCancelled };

export interface ImportHooks {
  progress(stage: ImportStage, done: number, total: number): void;
  isCancelled(): boolean;
  /** Lets the host flush messages and handle cancellation between batches. */
  yieldToHost(): Promise<void>;
  /** How long to wait for one vector write before replacing the layer. */
  vectorMs?: number;
}

export interface ImportEnv {
  api: PluginAPI;
  fonts: FontManager;
  /** Supplied by the session so it can roll back if this run is abandoned. */
  tracker?: Tracker;
}

export interface ImportResult {
  summary: ImportSummary;
  roots: SceneNode[];
}

const BATCH = 40;
const SLICE_MS = 30;
const minSize = 0.01;
const clip = (text: string, max = 200) => text.slice(0, max);

type Shape = FrameNode | RectangleNode | VectorNode;

/** A layer that cannot be built; it is replaced by a visible stand-in frame. */
class LayerError extends Error {}

export async function importNative(
  env: ImportEnv,
  bundle: NativeBundle,
  options: ImportOptions,
  hooks: ImportHooks,
): Promise<ImportResult> {
  const { api, fonts } = env;
  const { nodes, scene, assets } = bundle;
  const tracker = env.tracker ?? new Tracker();
  const warnings = new Set<string>();
  const warn = (message: string) => {
    if (warnings.size < 150) warnings.add(message.slice(0, 380));
  };
  const check = () => {
    if (hooks.isCancelled()) throw new ImportCancelled();
  };
  const clock = () => Date.now();
  const stageMs = { fonts: 0, images: 0, layers: 0, styles: 0 };
  let lastYield = clock();
  const tick = async () => {
    check();
    if (clock() - lastYield >= SLICE_MS) {
      await hooks.yieldToHost();
      lastYield = clock();
      check();
    }
  };

  // Content lands on the page that was current when the import started, even
  // if the user switches pages while fonts or images load.
  const page = api.currentPage;
  const existing = [...page.children];
  const startedFocused = () => api.currentPage === page;

  try {
    // ---- fonts ----------------------------------------------------------
    let stageStart = clock();
    hooks.progress("fonts", 0, 0);
    await fonts.init();
    check();
    if (fonts.listFailure)
      warn(
        `Figma's font list was ${fonts.listFailure === "timeout" ? "too slow to read" : "unavailable"}, so fonts were matched by trying them one by one.`,
      );
    const substitutions = new Map<
      string,
      ImportSummary["substitutions"][number]
    >();
    // Intended font per text layer, and the Figma font that matched it.
    const faceKey = (face: FontFace) => `${face.family}|${face.style}`;
    const requests = new Map<
      string,
      { face: FontFace; request: NativeTextNode["font"] & { text: string } }
    >();
    const matched = new Map<string, FontFace>();
    const keyOf = (n: NativeTextNode) =>
      `${n.font.family}|${n.font.style}|${/[ঀ-৿]/.test(n.characters) ? "bn" : ""}`;
    for (const node of nodes) {
      if (node.type !== "TEXT") continue;
      const key = keyOf(node);
      if (matched.has(key)) continue;
      const result = fonts.resolve({ ...node.font, text: node.characters });
      matched.set(key, result.font);
      if (!requests.has(faceKey(result.font)))
        requests.set(faceKey(result.font), {
          face: result.font,
          request: { ...node.font, text: node.characters },
        });
      if (result.substitution)
        substitutions.set(
          `${result.substitution.from}>${result.substitution.to}`,
          {
            ...result.substitution,
            from: clip(result.substitution.from),
            to: clip(result.substitution.to),
          },
        );
    }
    const toLoad = [...requests.values()].map((r) => r.face);
    hooks.progress("fonts", 0, toLoad.length);
    const outcome = await fonts.loadAll(
      toLoad,
      (done, total) => hooks.progress("fonts", done, total),
      hooks.isCancelled,
    );
    check();
    // A font that would not load is replaced by the first installed family
    // that does load. Nothing is assumed to exist.
    const applied = new Map<string, FontFace | undefined>();
    let loadedFonts = 0;
    let fallbacks = 0;
    const failedFonts: string[] = [];
    for (const { face, request } of requests.values()) {
      const key = faceKey(face);
      if (outcome.get(key)) {
        applied.set(key, face);
        loadedFonts++;
        continue;
      }
      failedFonts.push(key);
      const replacement = await fonts.loadFirst(
        fonts
          .fallbackCandidates({ ...request, text: request.text })
          .filter((c) => faceKey(c) !== key),
        hooks.isCancelled,
      );
      check();
      applied.set(key, replacement);
      if (replacement) {
        fallbacks++;
        const from = clip(`${request.family} ${request.style}`);
        substitutions.set(`${from}>${faceKey(replacement)}`, {
          from,
          to: clip(`${replacement.family} ${replacement.style}`),
          reason: "missing",
        });
      }
    }
    if (failedFonts.length) {
      const timedOut = failedFonts.some(
        (key) => fonts.failures.get(key) === "timeout",
      );
      warn(
        `${failedFonts.length} font style(s) could not be loaded in Figma${timedOut ? " (Figma did not answer in time)" : ""}. ${fallbacks} used an installed fallback font; text that found none was not imported.`,
      );
    }
    const fontFor = (n: NativeTextNode): FontFace | undefined => {
      const intended = matched.get(keyOf(n));
      return intended ? applied.get(faceKey(intended)) : undefined;
    };
    stageMs.fonts = clock() - stageStart;

    // ---- images ---------------------------------------------------------
    check();
    stageStart = clock();
    const hashes = new Map<number, string>();
    hooks.progress("images", 0, assets.length);
    let imageIndex = 0;
    for (const asset of assets) {
      try {
        hashes.set(asset.id, api.createImage(asset.bytes).hash);
      } catch {
        warn("An image could not be added to Figma.");
      }
      if (++imageIndex % 20 === 0) {
        hooks.progress("images", imageIndex, assets.length);
        await tick();
      }
    }
    stageMs.images = clock() - stageStart;

    // ---- layers ---------------------------------------------------------
    stageStart = clock();
    const created: SceneNode[] = [];
    const counts = {
      frames: 0,
      texts: 0,
      images: 0,
      vectors: 0,
      layerFailures: 0,
      standIns: 0,
    };
    const writeFailures = new Map<string, number>();
    hooks.progress("layers", 0, nodes.length);
    for (let i = 0; i < nodes.length; i++) {
      if (i % BATCH === 0) {
        hooks.progress("layers", i, nodes.length);
        await tick();
      }
      const node = nodes[i];
      if (!node) continue;
      const parent = node.parent < 0 ? undefined : created[node.parent];
      const parentSpec = node.parent < 0 ? undefined : nodes[node.parent];
      const inFlow =
        parentSpec?.type === "FRAME" &&
        parentSpec.layout !== undefined &&
        !node.absolute;
      const ctx: Context = {
        hashes,
        fontFor,
        warn,
        counts,
        writeFailures,
        inFlow,
        vectorMs: hooks.vectorMs ?? 20_000,
        parentVertical:
          parentSpec?.type === "FRAME" &&
          parentSpec.layout?.mode === "VERTICAL",
        track: (made) => tracker.node(made),
        attach: (child) => {
          if (parent && "appendChild" in parent) parent.appendChild(child);
          else page.appendChild(child);
        },
      };
      let made: SceneNode | undefined;
      try {
        made = await createNode(api, node, ctx);
      } catch (error) {
        counts.layerFailures++;
        warn(
          `A layer could not be created: ${clip((error as Error).message ?? "unknown error", 120)}`,
        );
      }
      if (!made) {
        // Keep indices aligned. The stand-in keeps the layer's geometry and
        // layout and stays visible, so its descendants are not hidden with it.
        made = standIn(api, node, ctx);
      }
      if (node.parent < 0) tracker.root(made);
      created.push(made);
    }
    check();
    stageMs.layers = clock() - stageStart;

    // ---- placement ------------------------------------------------------
    const roots = scene.roots
      .map((index) => created[index])
      .filter((r): r is SceneNode => Boolean(r));
    placeRoots(api, roots as FrameNode[], existing);

    // ---- design system --------------------------------------------------
    stageStart = clock();
    hooks.progress("styles", 0, 1);
    const styles = await applyDesignSystem({
      api,
      bundle,
      created,
      options,
      tracker,
      warn,
      hashes,
      tick,
    });
    check();
    stageMs.styles = clock() - stageStart;

    // ---- finish ---------------------------------------------------------
    hooks.progress("finishing", 0, 1);
    const focused = startedFocused();
    if (focused) {
      page.selection = roots;
      api.viewport.scrollAndZoomIntoView(roots);
    }
    api.commitUndo();
    if (counts.layerFailures)
      warn(
        `${counts.layerFailures} layer(s) could not be created and were replaced by empty frames.`,
      );
    const failedWrites = [...writeFailures.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12);
    const writes = failedWrites.reduce((sum, [, n]) => sum + n, 0);
    if (writes)
      warn(
        `Some style settings were not accepted by Figma (${failedWrites
          .slice(0, 4)
          .map(([name, n]) => `${name} ×${n}`)
          .join(", ")}).`,
      );
    if (!focused)
      warn(
        `The import was added to the page “${page.name}”, which is no longer the current page.`,
      );
    tracker.commit();

    return {
      roots,
      summary: {
        frames: counts.frames,
        layers: nodes.length,
        texts: counts.texts,
        images: counts.images,
        vectors: counts.vectors,
        rootIds: roots.map((r) => r.id),
        page: clip(page.name),
        focused,
        warnings: [...warnings],
        substitutions: [...substitutions.values()].slice(0, 200),
        styles,
        stats: {
          fonts: {
            requested: requests.size,
            loaded: loadedFonts,
            failed: failedFonts.length,
            fallbacks,
          },
          standIns: counts.standIns,
          layerFailures: counts.layerFailures,
          propertyFailures: writes,
          failedWrites: failedWrites.map(([name, count]) => ({
            name: clip(name, 60),
            count,
          })),
          stageMs,
        },
      },
    };
  } catch (error) {
    tracker.rollback();
    throw error;
  }
}

interface Context {
  hashes: ReadonlyMap<number, string>;
  fontFor(node: NativeTextNode): FontFace | undefined;
  warn(message: string): void;
  counts: {
    frames: number;
    texts: number;
    images: number;
    vectors: number;
    layerFailures: number;
    standIns: number;
  };
  /** Property writes Figma rejected, by property name. */
  writeFailures: Map<string, number>;
  inFlow: boolean;
  parentVertical: boolean;
  vectorMs: number;
  /** Registers a node for rollback the moment it exists. */
  track(node: SceneNode): void;
  attach(node: SceneNode): void;
}

/**
 * One property write that Figma may refuse. The failure is recorded under the
 * property's name so the report says what was dropped, not just that something was.
 */
const safeSet = <T>(name: string, apply: () => T, ctx: Context) => {
  try {
    return apply();
  } catch {
    ctx.writeFailures.set(name, (ctx.writeFailures.get(name) ?? 0) + 1);
    return undefined;
  }
};

function applyBase(
  node: SceneNode & LayoutMixin & BlendMixin,
  spec: NativeNode,
  ctx: Context,
) {
  node.name = spec.name || spec.type.toLowerCase();
  node.visible = spec.visible;
  node.opacity = spec.opacity;
  if (spec.blend !== "NORMAL")
    safeSet("blendMode", () => (node.blendMode = toBlendMode(spec.blend)), ctx);
  if (spec.mask)
    safeSet(
      "isMask",
      () => ((node as unknown as { isMask: boolean }).isMask = true),
      ctx,
    );
}

/** Positioning that needs the node to already sit inside its parent. */
function place(node: SceneNode & LayoutMixin, spec: NativeNode, ctx: Context) {
  if (ctx.inFlow) {
    if (spec.grow)
      safeSet("layoutGrow", () => (node.layoutGrow = spec.grow ?? 0), ctx);
    // Text keeps its measured width; stretching it would re-wrap differently.
    if (spec.stretch && spec.type !== "TEXT")
      safeSet("layoutAlign", () => (node.layoutAlign = "STRETCH"), ctx);
    return;
  }
  if (spec.absolute)
    safeSet(
      "layoutPositioning",
      () => (node.layoutPositioning = "ABSOLUTE"),
      ctx,
    );
  const [a, b, tx, c, d, ty] = spec.transform;
  if (a === 1 && b === 0 && c === 0 && d === 1) {
    node.x = tx;
    node.y = ty;
  } else {
    safeSet(
      "relativeTransform",
      () =>
        (node.relativeTransform = [
          [a, b, tx],
          [c, d, ty],
        ]),
      ctx,
    );
  }
}

function applyShape(
  node: Shape,
  spec: Extract<NativeNode, { fills: unknown; strokes: unknown }>,
  ctx: Context,
) {
  safeSet(
    "fills",
    () => (node.fills = toPaints(spec.fills, ctx.hashes, ctx.warn)),
    ctx,
  );
  ctx.counts.images += spec.fills.filter((p) => p.type === "IMAGE").length;
  const strokes = safeSet(
    "strokes",
    () => toPaints(spec.strokes, ctx.hashes, ctx.warn),
    ctx,
  );
  if (strokes?.length && (spec.strokeWeight > 0 || spec.strokeSides)) {
    safeSet("strokes", () => (node.strokes = strokes), ctx);
    safeSet("strokeAlign", () => (node.strokeAlign = spec.strokeAlign), ctx);
    if (spec.strokeSides && node.type !== "VECTOR") {
      const [top, right, bottom, left] = spec.strokeSides;
      safeSet(
        "strokeSides",
        () => {
          const sided = node as FrameNode | RectangleNode;
          sided.strokeTopWeight = top;
          sided.strokeRightWeight = right;
          sided.strokeBottomWeight = bottom;
          sided.strokeLeftWeight = left;
        },
        ctx,
      );
    } else {
      safeSet(
        "strokeWeight",
        () => (node.strokeWeight = spec.strokeWeight),
        ctx,
      );
    }
    if (spec.dash?.length)
      safeSet("dashPattern", () => (node.dashPattern = spec.dash ?? []), ctx);
  } else {
    safeSet("strokes", () => (node.strokes = []), ctx);
  }
  if (spec.effects.length)
    safeSet("effects", () => (node.effects = toEffects(spec.effects)), ctx);
  if (node.type !== "VECTOR") {
    const [tl, tr, br, bl] = spec.radii;
    const target = node as FrameNode | RectangleNode;
    if (tl === tr && tr === br && br === bl) {
      if (tl > 0)
        safeSet("cornerRadius", () => (target.cornerRadius = tl), ctx);
    } else {
      safeSet(
        "cornerRadius",
        () => {
          target.topLeftRadius = tl;
          target.topRightRadius = tr;
          target.bottomRightRadius = br;
          target.bottomLeftRadius = bl;
        },
        ctx,
      );
    }
  }
}

/**
 * Creates a node, finishes it, then moves it into its parent. A node that
 * fails at any step is removed again, so no half-built layer is left behind.
 */
async function createNode(
  api: PluginAPI,
  spec: NativeNode,
  ctx: Context,
): Promise<SceneNode | undefined> {
  let node: SceneNode | undefined;
  try {
    switch (spec.type) {
      case "FRAME": {
        const frame = api.createFrame();
        node = frame;
        ctx.track(frame);
        applyBase(frame, spec, ctx);
        frame.resize(
          Math.max(minSize, spec.width),
          Math.max(minSize, spec.height),
        );
        frame.clipsContent = spec.clips;
        applyShape(frame, spec, ctx);
        if (spec.layout) applyLayout(frame, spec, ctx);
        ctx.attach(frame);
        place(frame, spec, ctx);
        ctx.counts.frames++;
        return frame;
      }
      case "RECTANGLE": {
        const rect = api.createRectangle();
        node = rect;
        ctx.track(rect);
        applyBase(rect, spec, ctx);
        rect.resize(
          Math.max(minSize, spec.width),
          Math.max(minSize, spec.height),
        );
        applyShape(rect, spec, ctx);
        ctx.attach(rect);
        place(rect, spec, ctx);
        return rect;
      }
      case "VECTOR": {
        const vector = api.createVector();
        node = vector;
        ctx.track(vector);
        applyBase(vector, spec, ctx);
        const written = await settleWithin(
          vector.setVectorNetworkAsync({
            vertices: spec.network.vertices.map((v) => ({ x: v.x, y: v.y })),
            segments: spec.network.segments.map((s) => ({
              start: s.start,
              end: s.end,
              tangentStart: s.ts,
              tangentEnd: s.te,
            })),
            regions: spec.network.regions.map((r) => ({
              windingRule: r.rule,
              loops: r.loops,
            })),
          }),
          ctx.vectorMs,
        );
        if (!written.ok)
          throw new LayerError(
            written.reason === "timeout"
              ? "Figma did not accept a vector in time"
              : "Figma rejected a vector",
          );
        applyShape(vector, spec, ctx);
        if (spec.cap && spec.cap !== "NONE")
          safeSet(
            "strokeCap",
            () => (vector.strokeCap = spec.cap as StrokeCap),
            ctx,
          );
        ctx.attach(vector);
        place(vector, spec, ctx);
        ctx.counts.vectors++;
        return vector;
      }
      case "TEXT": {
        const text = api.createText();
        node = text;
        ctx.track(text);
        buildText(text, spec, ctx);
        ctx.attach(text);
        placeText(text, spec, ctx);
        ctx.counts.texts++;
        return text;
      }
    }
  } catch (error) {
    // Never leave a half-built layer on the page.
    try {
      if (node && !node.removed) node.remove();
    } catch {
      /* already gone */
    }
    throw error;
  }
}

/**
 * Replaces a layer that could not be created. It keeps the layer's size,
 * position and auto layout and stays visible, so children that rely on it as
 * a parent are neither hidden nor moved.
 */
function standIn(api: PluginAPI, spec: NativeNode, ctx: Context): SceneNode {
  const stand = api.createFrame();
  ctx.track(stand);
  stand.name = clip(`${spec.name || spec.type.toLowerCase()} (not imported)`);
  safeSet("fills", () => (stand.fills = []), ctx);
  safeSet(
    "resize",
    () =>
      stand.resize(
        Math.max(minSize, spec.width),
        Math.max(minSize, spec.height),
      ),
    ctx,
  );
  safeSet("clipsContent", () => (stand.clipsContent = false), ctx);
  if (spec.type === "FRAME" && spec.layout) applyLayout(stand, spec, ctx);
  ctx.attach(stand);
  place(stand, spec, ctx);
  ctx.counts.standIns++;
  return stand;
}

function applyLayout(frame: FrameNode, spec: NativeFrameNode, ctx: Context) {
  const layout = spec.layout;
  if (!layout) return;
  // Each write is separate: one refused property must not skip the rest,
  // above all the sizing modes that keep the frame from collapsing.
  const set = <T>(name: string, apply: () => T) => safeSet(name, apply, ctx);
  set("layoutMode", () => (frame.layoutMode = layout.mode));
  set("itemSpacing", () => (frame.itemSpacing = Math.max(0, layout.spacing)));
  set("padding", () => {
    frame.paddingTop = Math.max(0, layout.padding[0]);
    frame.paddingRight = Math.max(0, layout.padding[1]);
    frame.paddingBottom = Math.max(0, layout.padding[2]);
    frame.paddingLeft = Math.max(0, layout.padding[3]);
  });
  set(
    "primaryAxisAlignItems",
    () =>
      (frame.primaryAxisAlignItems =
        layout.primaryAlign === "BASELINE" ? "MIN" : layout.primaryAlign),
  );
  set(
    "counterAxisAlignItems",
    () =>
      (frame.counterAxisAlignItems =
        layout.counterAlign === "SPACE_BETWEEN" ? "MIN" : layout.counterAlign),
  );
  if (layout.wrap && layout.mode === "HORIZONTAL") {
    set("layoutWrap", () => (frame.layoutWrap = "WRAP"));
    if (layout.counterSpacing !== undefined)
      set(
        "counterAxisSpacing",
        () =>
          (frame.counterAxisSpacing = Math.max(0, layout.counterSpacing ?? 0)),
      );
  }
  // Sizing modes come last: resize() above fixed both axes.
  set(
    "primaryAxisSizingMode",
    () => (frame.primaryAxisSizingMode = layout.primarySizing),
  );
  set(
    "counterAxisSizingMode",
    () => (frame.counterAxisSizingMode = layout.counterSizing),
  );
}

/** Everything about a text layer that does not depend on its parent. */
function buildText(text: TextNode, spec: NativeTextNode, ctx: Context) {
  const font = ctx.fontFor(spec);
  if (!font)
    throw new LayerError(
      `no usable font loaded for ${clip(spec.font.family, 60)} ${clip(spec.font.style, 30)}`,
    );
  text.fontName = font;
  text.characters = spec.characters;
  text.fontSize = spec.size;
  text.name = spec.name || spec.characters.slice(0, 40);
  text.visible = spec.visible;
  text.opacity = spec.opacity;
  safeSet(
    "textStyle",
    () => {
      text.lineHeight =
        spec.lineHeight.unit === "AUTO"
          ? { unit: "AUTO" }
          : { unit: spec.lineHeight.unit, value: spec.lineHeight.value ?? 0 };
      text.letterSpacing = {
        unit: spec.letterSpacing.unit,
        value: spec.letterSpacing.value,
      };
      text.textAlignHorizontal = spec.hAlign;
      text.textAlignVertical = spec.vAlign;
      text.textDecoration = spec.decoration;
    },
    ctx,
  );
  if (spec.textCase !== "ORIGINAL")
    safeSet("textCase", () => (text.textCase = spec.textCase as TextCase), ctx);
  safeSet(
    "fills",
    () => (text.fills = toPaints(spec.fills, ctx.hashes, ctx.warn)),
    ctx,
  );
  if (spec.effects.length)
    safeSet("effects", () => (text.effects = toEffects(spec.effects)), ctx);
  if (spec.blend !== "NORMAL")
    safeSet("blendMode", () => (text.blendMode = toBlendMode(spec.blend)), ctx);

  if (isSingleLine(spec)) {
    // A line never wraps: it keeps its text anchor if the replacement font is
    // wider or narrower than the measured one.
    safeSet(
      "textAutoResize",
      () => (text.textAutoResize = "WIDTH_AND_HEIGHT"),
      ctx,
    );
  } else {
    const { truncation } = spec;
    safeSet(
      "textAutoResize",
      () => {
        text.resize(
          Math.max(minSize, spec.width),
          Math.max(minSize, spec.height),
        );
        // An ellipsis keeps the container's fixed box. A line clamp lets the
        // height follow its line limit, so a wider fallback font cannot hide
        // lines the browser showed.
        text.textAutoResize =
          truncation && !truncation.maxLines ? "NONE" : "HEIGHT";
      },
      ctx,
    );
    if (truncation)
      safeSet(
        "textTruncation",
        () => {
          text.textTruncation = "ENDING";
          if (truncation.maxLines) text.maxLines = truncation.maxLines;
        },
        ctx,
      );
  }
}

/**
 * A line the browser did not wrap or cut. Text it truncated keeps its container
 * box instead, or the full string would spill out of the card it sits in.
 */
function isSingleLine(spec: NativeTextNode) {
  if (spec.truncation || spec.characters.includes("\n")) return false;
  const lineHeightPx =
    spec.lineHeight.unit === "PIXELS"
      ? (spec.lineHeight.value ?? spec.size * 1.3)
      : spec.lineHeight.unit === "PERCENT"
        ? ((spec.lineHeight.value ?? 100) / 100) * spec.size
        : spec.size * 1.3;
  return spec.height < lineHeightPx * 1.6;
}

/** Parent-relative placement of a text layer, after it was attached. */
function placeText(text: TextNode, spec: NativeTextNode, ctx: Context) {
  if (ctx.inFlow) return;
  const singleLine = isSingleLine(spec);
  const [a, b, tx, c, d, ty] = spec.transform;
  const plain = a === 1 && b === 0 && c === 0 && d === 1;
  if (spec.mask) safeSet("isMask", () => (text.isMask = true), ctx);
  if (spec.absolute)
    safeSet(
      "layoutPositioning",
      () => (text.layoutPositioning = "ABSOLUTE"),
      ctx,
    );
  if (plain) {
    let x = tx;
    if (singleLine) {
      const delta = spec.width - text.width;
      x +=
        spec.hAlign === "CENTER"
          ? delta / 2
          : spec.hAlign === "RIGHT"
            ? delta
            : 0;
    }
    text.x = x;
    text.y = ty;
  } else {
    safeSet(
      "relativeTransform",
      () =>
        (text.relativeTransform = [
          [a, b, tx],
          [c, d, ty],
        ]),
      ctx,
    );
  }
}
