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
import { FontManager, fallbackFamily, type FontFace } from "./font-manager";
import { toBlendMode, toEffects, toPaints } from "./paint-writer";
import { placeRoots } from "./placement";
import { applyDesignSystem } from "./style-writer";
import { Tracker } from "./rollback";

export class ImportCancelled extends Error {
  constructor() {
    super("Import cancelled.");
    this.name = "ImportCancelled";
  }
}

export interface ImportHooks {
  progress(stage: ImportStage, done: number, total: number): void;
  isCancelled(): boolean;
  /** Lets the host flush messages and handle cancellation between batches. */
  yieldToHost(): Promise<void>;
}

export interface ImportEnv {
  api: PluginAPI;
  fonts: FontManager;
}

export interface ImportResult {
  summary: ImportSummary;
  roots: SceneNode[];
}

const BATCH = 120;
const minSize = 0.01;

type Shape = FrameNode | RectangleNode | VectorNode;

export async function importNative(
  env: ImportEnv,
  bundle: NativeBundle,
  options: ImportOptions,
  hooks: ImportHooks,
): Promise<ImportResult> {
  const { api, fonts } = env;
  const { nodes, scene, assets } = bundle;
  const tracker = new Tracker();
  const warnings = new Set<string>();
  const warn = (message: string) => {
    if (warnings.size < 150) warnings.add(message.slice(0, 380));
  };
  const check = () => {
    if (hooks.isCancelled()) throw new ImportCancelled();
  };

  // Content lands on the page that was current when the import started, even
  // if the user switches pages while fonts or images load.
  const page = api.currentPage;
  const existing = [...page.children];
  const startedFocused = () => api.currentPage === page;

  try {
    // ---- fonts ----------------------------------------------------------
    hooks.progress("fonts", 0, 1);
    await fonts.init();
    const resolved = new Map<string, FontFace>();
    const substitutions = new Map<
      string,
      ImportSummary["substitutions"][number]
    >();
    const requested = new Map<string, FontFace>();
    const keyOf = (n: NativeTextNode) =>
      `${n.font.family}|${n.font.style}|${/[ঀ-৿]/.test(n.characters) ? "bn" : ""}`;
    for (const node of nodes) {
      if (node.type !== "TEXT") continue;
      const key = keyOf(node);
      if (resolved.has(key)) continue;
      const result = fonts.resolve({ ...node.font, text: node.characters });
      resolved.set(key, result.font);
      requested.set(`${result.font.family}|${result.font.style}`, result.font);
      if (result.substitution)
        substitutions.set(
          `${result.substitution.from}>${result.substitution.to}`,
          result.substitution,
        );
    }
    const toLoad = [...requested.values()];
    const failed = new Set<string>();
    for (let i = 0; i < toLoad.length; i += 8) {
      check();
      const batch = toLoad.slice(i, i + 8);
      const results = await Promise.all(batch.map((font) => fonts.load(font)));
      results.forEach((ok, j) => {
        const font = batch[j];
        if (!ok && font) failed.add(`${font.family}|${font.style}`);
      });
      hooks.progress("fonts", Math.min(i + 8, toLoad.length), toLoad.length);
    }
    const safeFont: FontFace = { family: fallbackFamily, style: "Regular" };
    await fonts.load(safeFont);
    if (failed.size)
      warn(
        `${failed.size} font style(s) could not be loaded; Inter was used instead.`,
      );
    const fontFor = (n: NativeTextNode): FontFace => {
      const font = resolved.get(keyOf(n)) ?? safeFont;
      return failed.has(`${font.family}|${font.style}`) ? safeFont : font;
    };

    // ---- images ---------------------------------------------------------
    check();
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
        check();
        hooks.progress("images", imageIndex, assets.length);
        await hooks.yieldToHost();
      }
    }

    // ---- layers ---------------------------------------------------------
    const created: SceneNode[] = [];
    const counts = { frames: 0, texts: 0, images: 0, vectors: 0, failures: 0 };
    hooks.progress("layers", 0, nodes.length);
    for (let i = 0; i < nodes.length; i++) {
      if (i % BATCH === 0) {
        check();
        hooks.progress("layers", i, nodes.length);
        await hooks.yieldToHost();
      }
      const node = nodes[i];
      if (!node) continue;
      const parent = node.parent < 0 ? undefined : created[node.parent];
      const parentSpec = node.parent < 0 ? undefined : nodes[node.parent];
      const inFlow =
        parentSpec?.type === "FRAME" &&
        parentSpec.layout !== undefined &&
        !node.absolute;
      let made: SceneNode | undefined;
      try {
        made = await createNode(api, node, {
          hashes,
          fontFor,
          warn,
          counts,
          inFlow,
          parentVertical:
            parentSpec?.type === "FRAME" &&
            parentSpec.layout?.mode === "VERTICAL",
          attach: (child) => {
            if (parent && "appendChild" in parent) parent.appendChild(child);
            else page.appendChild(child);
          },
        });
      } catch (error) {
        counts.failures++;
        warn(
          `A layer could not be created: ${(error as Error).message?.slice(0, 120)}`,
        );
      }
      if (!made) {
        // Keep indices aligned; descendants of a failed frame fall back to a
        // stand-in frame so nothing is silently moved to another parent.
        const stand = api.createFrame();
        stand.name = `${node.name} (not imported)`;
        stand.fills = [];
        stand.visible = false;
        (parent && "appendChild" in parent ? parent : page).appendChild(stand);
        made = stand;
      }
      if (node.parent < 0) tracker.root(made);
      created.push(made);
    }
    check();

    // ---- placement ------------------------------------------------------
    const roots = scene.roots
      .map((index) => created[index])
      .filter((r): r is SceneNode => Boolean(r));
    placeRoots(api, roots as FrameNode[], existing);

    // ---- design system --------------------------------------------------
    hooks.progress("styles", 0, 1);
    const styles = await applyDesignSystem({
      api,
      bundle,
      created,
      options,
      tracker,
      warn,
      hashes,
    });
    check();

    // ---- finish ---------------------------------------------------------
    hooks.progress("finishing", 0, 1);
    const focused = startedFocused();
    if (focused) {
      page.selection = roots;
      api.viewport.scrollAndZoomIntoView(roots);
    }
    api.commitUndo();
    if (counts.failures)
      warn(`${counts.failures} layer(s) could not be fully created.`);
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
        page: page.name,
        focused,
        warnings: [...warnings],
        substitutions: [...substitutions.values()],
        styles,
      },
    };
  } catch (error) {
    tracker.rollback();
    throw error;
  }
}

interface Context {
  hashes: ReadonlyMap<number, string>;
  fontFor(node: NativeTextNode): FontFace;
  warn(message: string): void;
  counts: {
    frames: number;
    texts: number;
    images: number;
    vectors: number;
    failures: number;
  };
  inFlow: boolean;
  parentVertical: boolean;
  attach(node: SceneNode): void;
}

const safeSet = <T>(apply: () => T, ctx: Context) => {
  try {
    return apply();
  } catch {
    ctx.counts.failures++;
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
    safeSet(() => (node.blendMode = toBlendMode(spec.blend)), ctx);
  if (spec.mask)
    safeSet(
      () => ((node as unknown as { isMask: boolean }).isMask = true),
      ctx,
    );
}

function place(node: SceneNode & LayoutMixin, spec: NativeNode, ctx: Context) {
  if (ctx.inFlow) {
    if (spec.grow) safeSet(() => (node.layoutGrow = spec.grow ?? 0), ctx);
    // Text keeps its measured width; stretching it would re-wrap differently.
    if (spec.stretch && spec.type !== "TEXT")
      safeSet(() => (node.layoutAlign = "STRETCH"), ctx);
    return;
  }
  if (spec.absolute) safeSet(() => (node.layoutPositioning = "ABSOLUTE"), ctx);
  const [a, b, tx, c, d, ty] = spec.transform;
  if (a === 1 && b === 0 && c === 0 && d === 1) {
    node.x = tx;
    node.y = ty;
  } else {
    safeSet(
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
  node.fills = toPaints(spec.fills, ctx.hashes, ctx.warn);
  ctx.counts.images += spec.fills.filter((p) => p.type === "IMAGE").length;
  const strokes = toPaints(spec.strokes, ctx.hashes, ctx.warn);
  if (strokes.length && (spec.strokeWeight > 0 || spec.strokeSides)) {
    node.strokes = strokes;
    safeSet(() => (node.strokeAlign = spec.strokeAlign), ctx);
    if (spec.strokeSides && node.type !== "VECTOR") {
      const [top, right, bottom, left] = spec.strokeSides;
      safeSet(() => {
        const sided = node as FrameNode | RectangleNode;
        sided.strokeTopWeight = top;
        sided.strokeRightWeight = right;
        sided.strokeBottomWeight = bottom;
        sided.strokeLeftWeight = left;
      }, ctx);
    } else {
      node.strokeWeight = spec.strokeWeight;
    }
    if (spec.dash?.length)
      safeSet(() => (node.dashPattern = spec.dash ?? []), ctx);
  } else {
    node.strokes = [];
  }
  if (spec.effects.length)
    safeSet(() => (node.effects = toEffects(spec.effects)), ctx);
  if (node.type !== "VECTOR") {
    const [tl, tr, br, bl] = spec.radii;
    const target = node as FrameNode | RectangleNode;
    if (tl === tr && tr === br && br === bl) {
      if (tl > 0) safeSet(() => (target.cornerRadius = tl), ctx);
    } else {
      safeSet(() => {
        target.topLeftRadius = tl;
        target.topRightRadius = tr;
        target.bottomRightRadius = br;
        target.bottomLeftRadius = bl;
      }, ctx);
    }
  }
}

async function createNode(
  api: PluginAPI,
  spec: NativeNode,
  ctx: Context,
): Promise<SceneNode | undefined> {
  switch (spec.type) {
    case "FRAME": {
      const frame = api.createFrame();
      ctx.attach(frame);
      applyBase(frame, spec, ctx);
      frame.resize(
        Math.max(minSize, spec.width),
        Math.max(minSize, spec.height),
      );
      frame.clipsContent = spec.clips;
      applyShape(frame, spec, ctx);
      if (spec.layout) applyLayout(frame, spec, ctx);
      place(frame, spec, ctx);
      ctx.counts.frames++;
      return frame;
    }
    case "RECTANGLE": {
      const rect = api.createRectangle();
      ctx.attach(rect);
      applyBase(rect, spec, ctx);
      rect.resize(
        Math.max(minSize, spec.width),
        Math.max(minSize, spec.height),
      );
      applyShape(rect, spec, ctx);
      place(rect, spec, ctx);
      return rect;
    }
    case "VECTOR": {
      const vector = api.createVector();
      ctx.attach(vector);
      applyBase(vector, spec, ctx);
      await vector.setVectorNetworkAsync({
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
      });
      applyShape(vector, spec, ctx);
      if (spec.cap && spec.cap !== "NONE")
        safeSet(() => (vector.strokeCap = spec.cap as StrokeCap), ctx);
      place(vector, spec, ctx);
      ctx.counts.vectors++;
      return vector;
    }
    case "TEXT": {
      const text = api.createText();
      ctx.attach(text);
      writeText(text, spec, ctx);
      ctx.counts.texts++;
      return text;
    }
  }
}

function applyLayout(frame: FrameNode, spec: NativeFrameNode, ctx: Context) {
  const layout = spec.layout;
  if (!layout) return;
  safeSet(() => {
    frame.layoutMode = layout.mode;
    frame.itemSpacing = Math.max(0, layout.spacing);
    frame.paddingTop = Math.max(0, layout.padding[0]);
    frame.paddingRight = Math.max(0, layout.padding[1]);
    frame.paddingBottom = Math.max(0, layout.padding[2]);
    frame.paddingLeft = Math.max(0, layout.padding[3]);
    frame.primaryAxisAlignItems =
      layout.primaryAlign === "BASELINE" ? "MIN" : layout.primaryAlign;
    frame.counterAxisAlignItems =
      layout.counterAlign === "SPACE_BETWEEN" ? "MIN" : layout.counterAlign;
    if (layout.wrap && layout.mode === "HORIZONTAL") {
      frame.layoutWrap = "WRAP";
      if (layout.counterSpacing !== undefined)
        frame.counterAxisSpacing = Math.max(0, layout.counterSpacing);
    }
    // Sizing modes come last: resize() above fixed both axes.
    frame.primaryAxisSizingMode = layout.primarySizing;
    frame.counterAxisSizingMode = layout.counterSizing;
  }, ctx);
}

function writeText(text: TextNode, spec: NativeTextNode, ctx: Context) {
  const font = ctx.fontFor(spec);
  safeSet(() => (text.fontName = font), ctx);
  text.characters = spec.characters;
  text.fontSize = spec.size;
  text.name = spec.name || spec.characters.slice(0, 40);
  text.visible = spec.visible;
  text.opacity = spec.opacity;
  safeSet(() => {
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
    if (spec.textCase !== "ORIGINAL") text.textCase = spec.textCase as TextCase;
  }, ctx);
  text.fills = toPaints(spec.fills, ctx.hashes, ctx.warn);
  if (spec.effects.length)
    safeSet(() => (text.effects = toEffects(spec.effects)), ctx);
  if (spec.blend !== "NORMAL")
    safeSet(() => (text.blendMode = toBlendMode(spec.blend)), ctx);

  const lineHeightPx =
    spec.lineHeight.unit === "PIXELS"
      ? (spec.lineHeight.value ?? spec.size * 1.3)
      : spec.lineHeight.unit === "PERCENT"
        ? ((spec.lineHeight.value ?? 100) / 100) * spec.size
        : spec.size * 1.3;
  const singleLine =
    spec.height < lineHeightPx * 1.6 && !spec.characters.includes("\n");
  const [a, b, tx, c, d, ty] = spec.transform;
  const plain = a === 1 && b === 0 && c === 0 && d === 1;
  if (singleLine) {
    // A line never wraps: it keeps its text anchor if the replacement font is
    // wider or narrower than the measured one.
    safeSet(() => (text.textAutoResize = "WIDTH_AND_HEIGHT"), ctx);
  } else {
    safeSet(() => {
      text.resize(
        Math.max(minSize, spec.width),
        Math.max(minSize, spec.height),
      );
      text.textAutoResize = "HEIGHT";
    }, ctx);
  }
  if (ctx.inFlow) return;
  if (spec.mask) safeSet(() => (text.isMask = true), ctx);
  if (spec.absolute) safeSet(() => (text.layoutPositioning = "ABSOLUTE"), ctx);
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
      () =>
        (text.relativeTransform = [
          [a, b, tx],
          [c, d, ty],
        ]),
      ctx,
    );
  }
}
