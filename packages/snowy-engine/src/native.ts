import { z } from "zod";

/**
 * Normalized native scene: the engine's conversion result reduced to plain,
 * validated data that maps directly onto the public Figma Plugin API.
 *
 * `toNativeScene` is an output adapter over the one conversion pipeline. It
 * does not inspect the DOM and contains no layout logic of its own.
 */

export const maxNativeNodes = 60_000;
export const maxNativeAssetBytes = 8 * 1024 * 1024;

const finite = z.number().finite().min(-1_000_000).max(1_000_000);
const unit = z.number().finite().min(0).max(1);
const text = (max = 200) => z.string().max(max);

const colorSchema = z.strictObject({ r: unit, g: unit, b: unit, a: unit });
const matrixSchema = z.tuple([finite, finite, finite, finite, finite, finite]);
const blendSchema = text(40);

const stopSchema = z.strictObject({ position: unit, color: colorSchema });

const paintBase = {
  opacity: unit,
  visible: z.boolean(),
  blend: blendSchema,
};

export const paintSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("SOLID"),
    color: colorSchema,
    ...paintBase,
  }),
  z.strictObject({
    type: z.enum([
      "GRADIENT_LINEAR",
      "GRADIENT_RADIAL",
      "GRADIENT_ANGULAR",
      "GRADIENT_DIAMOND",
    ]),
    stops: z.array(stopSchema).min(1).max(64),
    transform: matrixSchema,
    ...paintBase,
  }),
  z.strictObject({
    type: z.literal("IMAGE"),
    asset: z.number().int().nonnegative().max(100_000),
    mode: z.enum(["FILL", "FIT", "STRETCH", "TILE"]),
    scale: finite.optional(),
    rotation: finite.optional(),
    ...paintBase,
  }),
]);

export const effectSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.enum(["DROP_SHADOW", "INNER_SHADOW"]),
    color: colorSchema,
    x: finite,
    y: finite,
    radius: finite.min(0),
    spread: finite,
    blend: blendSchema,
    visible: z.boolean(),
    behind: z.boolean(),
  }),
  z.strictObject({
    type: z.enum(["LAYER_BLUR", "BACKGROUND_BLUR"]),
    radius: finite.min(0),
    visible: z.boolean(),
  }),
]);

const vertex = z.strictObject({ x: finite, y: finite });
export const vectorSchema = z.strictObject({
  vertices: z.array(vertex).max(20_000),
  segments: z
    .array(
      z.strictObject({
        start: z.number().int().nonnegative(),
        end: z.number().int().nonnegative(),
        ts: vertex,
        te: vertex,
      }),
    )
    .max(40_000),
  regions: z
    .array(
      z.strictObject({
        rule: z.enum(["NONZERO", "EVENODD"]),
        loops: z
          .array(z.array(z.number().int().nonnegative()).max(40_000))
          .max(2000),
      }),
    )
    .max(2000),
});

const sizing = z.enum(["FIXED", "AUTO"]);
const alignSchema = z.enum([
  "MIN",
  "CENTER",
  "MAX",
  "SPACE_BETWEEN",
  "BASELINE",
]);

const layoutSchema = z.strictObject({
  mode: z.enum(["HORIZONTAL", "VERTICAL"]),
  spacing: finite,
  counterSpacing: finite.optional(),
  wrap: z.boolean(),
  padding: z.tuple([finite, finite, finite, finite]),
  primaryAlign: alignSchema,
  counterAlign: alignSchema,
  primarySizing: sizing,
  counterSizing: sizing,
});

const common = {
  id: z.number().int().nonnegative(),
  /** Index into `nodes` of the parent, or -1 for a root frame. */
  parent: z.number().int().min(-1),
  name: text(),
  visible: z.boolean(),
  opacity: unit,
  blend: blendSchema,
  transform: matrixSchema,
  width: finite.min(0),
  height: finite.min(0),
  mask: z.enum(["ALPHA", "VECTOR", "LUMINANCE"]).optional(),
  /** Layout props that apply when the parent uses auto layout. */
  absolute: z.boolean().optional(),
  grow: finite.optional(),
  stretch: z.boolean().optional(),
};

const shape = {
  fills: z.array(paintSchema).max(32),
  strokes: z.array(paintSchema).max(32),
  strokeWeight: finite.min(0),
  strokeAlign: z.enum(["INSIDE", "OUTSIDE", "CENTER"]),
  strokeSides: z.tuple([finite, finite, finite, finite]).optional(),
  dash: z.array(finite.min(0)).max(16).optional(),
  effects: z.array(effectSchema).max(16),
  radii: z.tuple([finite, finite, finite, finite]),
};

export const nativeNodeSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("FRAME"),
    ...common,
    ...shape,
    clips: z.boolean(),
    layout: layoutSchema.optional(),
  }),
  z.strictObject({ type: z.literal("RECTANGLE"), ...common, ...shape }),
  z.strictObject({
    type: z.literal("VECTOR"),
    ...common,
    ...shape,
    network: vectorSchema,
    cap: text(20).optional(),
  }),
  z.strictObject({
    type: z.literal("TEXT"),
    ...common,
    characters: z.string().max(200_000),
    font: z.strictObject({
      family: text(),
      style: text(80),
      weight: z.number().int().min(1).max(1000),
      italic: z.boolean(),
    }),
    size: finite.min(0.1),
    lineHeight: z.strictObject({
      unit: z.enum(["PIXELS", "PERCENT", "AUTO"]),
      value: finite.optional(),
    }),
    letterSpacing: z.strictObject({
      unit: z.enum(["PIXELS", "PERCENT"]),
      value: finite,
    }),
    hAlign: z.enum(["LEFT", "CENTER", "RIGHT", "JUSTIFIED"]),
    vAlign: z.enum(["TOP", "CENTER", "BOTTOM"]),
    decoration: z.enum(["NONE", "UNDERLINE", "STRIKETHROUGH"]),
    textCase: text(24),
    /**
     * The browser cut this text short (`text-overflow: ellipsis` or a line
     * clamp). The box keeps its container size and Figma truncates with an
     * ellipsis; `maxLines` is set for a clamp.
     */
    truncation: z
      .strictObject({ maxLines: z.number().int().min(1).max(100).optional() })
      .optional(),
    fills: z.array(paintSchema).max(32),
    effects: z.array(effectSchema).max(16),
  }),
]);

export type NativeNode = z.infer<typeof nativeNodeSchema>;
export type NativePaint = z.infer<typeof paintSchema>;
export type NativeEffect = z.infer<typeof effectSchema>;
export type NativeVector = z.infer<typeof vectorSchema>;
export type NativeTextNode = Extract<NativeNode, { type: "TEXT" }>;
export type NativeFrameNode = Extract<NativeNode, { type: "FRAME" }>;

export const nativeSceneSchema = z.strictObject({
  version: z.literal(1),
  title: text(),
  /** Number of nodes expected; commits are checked against it. */
  count: z.number().int().positive().max(maxNativeNodes),
  /** Indices of root frames in the node order. */
  roots: z.array(z.number().int().nonnegative()).min(1).max(64),
  assets: z
    .array(
      z.strictObject({
        id: z.number().int().nonnegative(),
        mime: z.enum(["image/png", "image/jpeg", "image/gif"]),
        size: z.number().int().positive().max(maxNativeAssetBytes),
      }),
    )
    .max(4000),
});

export type NativeScene = z.infer<typeof nativeSceneSchema>;

export interface NativeBundle {
  scene: NativeScene;
  nodes: NativeNode[];
  assets: {
    id: number;
    mime: "image/png" | "image/jpeg" | "image/gif";
    bytes: Uint8Array;
  }[];
}

/** Validates the tree structure: parents precede children and roots are frames. */
export function validateNativeTree(scene: NativeScene, nodes: NativeNode[]) {
  if (nodes.length !== scene.count)
    throw new Error("Native scene node count does not match.");
  nodes.forEach((node, index) => {
    if (node.parent >= index)
      throw new Error("Native scene nodes are not ordered parent-first.");
    const parent = node.parent < 0 ? undefined : nodes[node.parent];
    if (node.parent >= 0 && parent?.type !== "FRAME")
      throw new Error("Native scene node has an invalid parent.");
    if (node.id !== index)
      throw new Error("Native scene node ids are inconsistent.");
  });
  for (const root of scene.roots)
    if (nodes[root]?.type !== "FRAME" || nodes[root].parent !== -1)
      throw new Error("Native scene root is not a top-level frame.");
  const assetIds = new Set(scene.assets.map((asset) => asset.id));
  const paints = (list: NativePaint[]) => {
    for (const paint of list)
      if (paint.type === "IMAGE" && !assetIds.has(paint.asset))
        throw new Error("Native scene references a missing asset.");
  };
  for (const node of nodes) {
    if ("fills" in node) paints(node.fills);
    if ("strokes" in node) paints(node.strokes);
  }
}

// ---- Kiwi node document -> native scene -----------------------------------

interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}
interface KiwiPaint {
  type: string;
  color?: Rgba;
  opacity?: number;
  visible?: boolean;
  blendMode?: string;
  stops?: { color: Rgba; position: number }[];
  transform?: Record<string, number>;
  image?: { dataBlob?: number };
  imageScaleMode?: string;
  scale?: number;
  rotation?: number;
}
interface KiwiEffect {
  type: string;
  visible?: boolean;
  radius?: number;
  color?: Rgba;
  offset?: { x: number; y: number };
  spread?: number;
  blendMode?: string;
  showShadowBehindNode?: boolean;
}
export interface KiwiNode {
  guid: { sessionID: number; localID: number };
  parentIndex?: {
    guid: { sessionID: number; localID: number };
    position: string;
  };
  type: string;
  name?: string;
  visible?: boolean;
  opacity?: number;
  blendMode?: string;
  size?: { x: number; y: number };
  transform?: Record<string, number>;
  mask?: boolean;
  maskType?: string;
  fillPaints?: KiwiPaint[];
  strokePaints?: KiwiPaint[];
  effects?: KiwiEffect[];
  strokeWeight?: number;
  strokeAlign?: string;
  strokeCap?: string;
  dashPattern?: number[];
  cornerRadius?: number;
  rectangleCornerRadiiIndependent?: boolean;
  rectangleTopLeftCornerRadius?: number;
  rectangleTopRightCornerRadius?: number;
  rectangleBottomRightCornerRadius?: number;
  rectangleBottomLeftCornerRadius?: number;
  borderStrokeWeightsIndependent?: boolean;
  borderTopWeight?: number;
  borderRightWeight?: number;
  borderBottomWeight?: number;
  borderLeftWeight?: number;
  frameMaskDisabled?: boolean;
  stackMode?: string;
  stackSpacing?: number;
  stackCounterSpacing?: number;
  stackWrap?: string;
  stackHorizontalPadding?: number;
  stackVerticalPadding?: number;
  stackPaddingRight?: number;
  stackPaddingBottom?: number;
  stackPrimaryAlignItems?: string;
  stackCounterAlignItems?: string;
  stackPrimarySizing?: string;
  stackCounterSizing?: string;
  stackChildPrimaryGrow?: number;
  stackChildAlignSelf?: string;
  stackPositioning?: string;
  characters?: string;
  textData?: { characters?: string };
  fontSize?: number;
  fontName?: { family: string; style: string };
  lineHeight?: { value: number; units: string };
  letterSpacing?: { value: number; units: string };
  textAlignHorizontal?: string;
  textAlignVertical?: string;
  textDecoration?: string;
  textCase?: string;
  textTruncation?: string;
  maxLines?: number;
  vectorData?: {
    vectorNetworkBlob: number;
    normalizedSize: { x: number; y: number };
  };
}
export interface KiwiDocument {
  nodeChanges: readonly KiwiNode[];
  blobs: readonly { bytes: ArrayLike<number> }[];
}

/** Largest magnitude the scene schema accepts; larger finite values are clamped, not rejected. */
const limit = 1_000_000;
const num = (value: number | undefined, fallback = 0) =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.min(limit, Math.max(-limit, value))
    : fallback;
const clamp01 = (value: number | undefined, fallback = 1) =>
  Math.min(1, Math.max(0, num(value, fallback)));
const color = (c: Rgba | undefined): Rgba => ({
  r: clamp01(c?.r, 0),
  g: clamp01(c?.g, 0),
  b: clamp01(c?.b, 0),
  a: clamp01(c?.a, 1),
});

function matrix(
  t: Record<string, number> | undefined,
): NativeNode["transform"] {
  return [
    num(t?.m00, 1),
    num(t?.m01, 0),
    num(t?.m02, 0),
    num(t?.m10, 0),
    num(t?.m11, 1),
    num(t?.m12, 0),
  ];
}

function mimeOf(
  bytes: Uint8Array,
): "image/png" | "image/jpeg" | "image/gif" | undefined {
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  )
    return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46)
    return "image/gif";
  return undefined;
}

/** Decodes a Figma vector network blob (little-endian) into plugin-API shape. */
export function decodeVectorNetwork(
  bytes: Uint8Array,
  scale: { x: number; y: number } = { x: 1, y: 1 },
): NativeVector {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  const need = (n: number) => {
    if (at + n > bytes.byteLength) throw new Error("Truncated vector network.");
  };
  const u32 = () => {
    need(4);
    const value = view.getUint32(at, true);
    at += 4;
    return value;
  };
  const f32 = () => {
    need(4);
    const value = view.getFloat32(at, true);
    at += 4;
    return value;
  };
  const vertexCount = u32();
  const segmentCount = u32();
  const regionCount = u32();
  if (vertexCount > 20_000 || segmentCount > 40_000 || regionCount > 2000)
    throw new Error("Vector network is too large.");
  const vertices: NativeVector["vertices"] = [];
  for (let i = 0; i < vertexCount; i++) {
    u32();
    vertices.push({ x: f32() * scale.x, y: f32() * scale.y });
  }
  const segments: NativeVector["segments"] = [];
  for (let i = 0; i < segmentCount; i++) {
    u32();
    const start = u32();
    const tsx = f32();
    const tsy = f32();
    const end = u32();
    const tex = f32();
    const tey = f32();
    if (start >= vertexCount || end >= vertexCount)
      throw new Error("Vector network references a missing vertex.");
    segments.push({
      start,
      end,
      ts: { x: tsx * scale.x, y: tsy * scale.y },
      te: { x: tex * scale.x, y: tey * scale.y },
    });
  }
  const regions: NativeVector["regions"] = [];
  for (let i = 0; i < regionCount; i++) {
    const style = u32();
    const loopCount = u32();
    if (loopCount > 2000) throw new Error("Vector region is too large.");
    const loops: number[][] = [];
    for (let l = 0; l < loopCount; l++) {
      const length = u32();
      if (length > 40_000) throw new Error("Vector loop is too large.");
      const loop: number[] = [];
      for (let s = 0; s < length; s++) {
        const segment = u32();
        if (segment >= segmentCount)
          throw new Error("Vector loop references a missing segment.");
        loop.push(segment);
      }
      loops.push(loop);
    }
    regions.push({ rule: style & 1 ? "NONZERO" : "EVENODD", loops });
  }
  return { vertices, segments, regions };
}

const blend = (mode: string | undefined) => mode || "NORMAL";

/** A clamp that is not a usable line count still truncates, just without a limit. */
const truncationOf = (maxLines: number | undefined) =>
  typeof maxLines === "number" &&
  Number.isInteger(maxLines) &&
  maxLines >= 1 &&
  maxLines <= 100
    ? { maxLines }
    : {};

const align = (value: string | undefined) => {
  switch (value) {
    case "CENTER":
      return "CENTER" as const;
    case "MAX":
      return "MAX" as const;
    case "SPACE_BETWEEN":
    case "SPACE_EVENLY":
      return "SPACE_BETWEEN" as const;
    case "BASELINE":
      return "BASELINE" as const;
    default:
      return "MIN" as const;
  }
};

/** Maps a Figma font style name to a numeric CSS-like weight and italic flag. */
export function fontWeightOf(style: string) {
  const s = style.toLowerCase();
  const italic = /italic|oblique/.test(s);
  const weights: [RegExp, number][] = [
    [/thin|hairline/, 100],
    [/extra[\s-]?light|ultra[\s-]?light/, 200],
    [/light/, 300],
    [/semi[\s-]?bold|demi[\s-]?bold/, 600],
    [/extra[\s-]?bold|ultra[\s-]?bold/, 800],
    [/black|heavy/, 900],
    [/bold/, 700],
    [/medium/, 500],
  ];
  const weight = weights.find(([pattern]) => pattern.test(s))?.[1] ?? 400;
  return { weight, italic };
}

export interface ToNativeOptions {
  /** Used when the document has no root frame title. */
  title?: string;
}

/**
 * Reduces a Kiwi node document (from `SnowyEngine.convert` or a decoded
 * `.snowyshot` archive) to a validated native scene bundle.
 */
export function toNativeScene(
  document: KiwiDocument,
  options: ToNativeOptions = {},
): NativeBundle {
  const changes = document.nodeChanges;
  const byGuid = new Map<string, KiwiNode>();
  const key = (g: { sessionID: number; localID: number }) =>
    `${g.sessionID}:${g.localID}`;
  for (const node of changes) byGuid.set(key(node.guid), node);

  const children = new Map<string, KiwiNode[]>();
  const roots: KiwiNode[] = [];
  for (const node of changes) {
    if (node.type === "DOCUMENT" || node.type === "CANVAS") continue;
    const parent = node.parentIndex && byGuid.get(key(node.parentIndex.guid));
    if (!parent) continue;
    if (parent.type === "CANVAS") {
      roots.push(node);
    } else if (parent.type !== "DOCUMENT") {
      const list = children.get(key(parent.guid)) ?? [];
      list.push(node);
      children.set(key(parent.guid), list);
    }
  }
  const order = (a: KiwiNode, b: KiwiNode) => {
    const x = a.parentIndex?.position ?? "";
    const y = b.parentIndex?.position ?? "";
    return x < y ? -1 : x > y ? 1 : 0;
  };
  roots.sort(order);
  for (const list of children.values()) list.sort(order);

  const assetIds = new Map<number, number>();
  const assets: NativeBundle["assets"] = [];
  const registerAsset = (blob: number | undefined) => {
    if (blob === undefined) return undefined;
    const known = assetIds.get(blob);
    if (known !== undefined) return known;
    const raw = document.blobs[blob]?.bytes;
    if (!raw) return undefined;
    const bytes = raw instanceof Uint8Array ? raw : Uint8Array.from(raw);
    const mime = mimeOf(bytes);
    if (!mime || !bytes.length || bytes.length > maxNativeAssetBytes)
      return undefined;
    const id = assets.length;
    assets.push({ id, mime, bytes });
    assetIds.set(blob, id);
    return id;
  };

  const paints = (list: KiwiPaint[] | undefined): NativePaint[] => {
    const out: NativePaint[] = [];
    for (const paint of list ?? []) {
      const base = {
        opacity: clamp01(paint.opacity),
        visible: paint.visible !== false,
        blend: blend(paint.blendMode),
      };
      if (paint.type === "SOLID") {
        out.push({ type: "SOLID", color: color(paint.color), ...base });
      } else if (paint.type.startsWith("GRADIENT_") && paint.stops?.length) {
        const type = (
          [
            "GRADIENT_LINEAR",
            "GRADIENT_RADIAL",
            "GRADIENT_ANGULAR",
            "GRADIENT_DIAMOND",
          ] as const
        ).find((t) => t === paint.type);
        if (!type) continue;
        out.push({
          type,
          stops: paint.stops.slice(0, 64).map((s) => ({
            position: clamp01(s.position, 0),
            color: color(s.color),
          })),
          transform: matrix(paint.transform),
          ...base,
        });
      } else if (paint.type === "IMAGE") {
        const asset = registerAsset(paint.image?.dataBlob);
        if (asset === undefined) continue;
        const mode = paint.imageScaleMode;
        out.push({
          type: "IMAGE",
          asset,
          mode:
            mode === "FIT" || mode === "STRETCH" || mode === "TILE"
              ? mode
              : "FILL",
          scale: paint.scale === undefined ? undefined : num(paint.scale, 1),
          rotation:
            paint.rotation === undefined ? undefined : num(paint.rotation, 0),
          ...base,
        });
      }
    }
    return out;
  };

  const effects = (list: KiwiEffect[] | undefined): NativeEffect[] => {
    const out: NativeEffect[] = [];
    for (const effect of list ?? []) {
      const visible = effect.visible !== false;
      if (effect.type === "DROP_SHADOW" || effect.type === "INNER_SHADOW") {
        out.push({
          type: effect.type,
          color: color(effect.color),
          x: num(effect.offset?.x),
          y: num(effect.offset?.y),
          radius: Math.max(0, num(effect.radius)),
          spread: num(effect.spread),
          blend: blend(effect.blendMode),
          visible,
          behind: effect.showShadowBehindNode === true,
        });
      } else if (
        effect.type === "FOREGROUND_BLUR" ||
        effect.type === "BACKGROUND_BLUR"
      ) {
        out.push({
          type:
            effect.type === "FOREGROUND_BLUR"
              ? "LAYER_BLUR"
              : "BACKGROUND_BLUR",
          radius: Math.max(0, num(effect.radius)),
          visible,
        });
      }
    }
    return out;
  };

  const nodes: NativeNode[] = [];
  const rootIndexes: number[] = [];

  const shapeOf = (node: KiwiNode) => {
    const independent = node.rectangleCornerRadiiIndependent === true;
    const all = Math.max(0, num(node.cornerRadius));
    const sides = node.borderStrokeWeightsIndependent === true;
    return {
      fills: paints(node.fillPaints),
      strokes: paints(node.strokePaints),
      strokeWeight: Math.max(0, num(node.strokeWeight)),
      strokeAlign: (node.strokeAlign === "OUTSIDE" ||
      node.strokeAlign === "CENTER"
        ? node.strokeAlign
        : "INSIDE") as "INSIDE" | "OUTSIDE" | "CENTER",
      strokeSides: sides
        ? ([
            Math.max(0, num(node.borderTopWeight)),
            Math.max(0, num(node.borderRightWeight)),
            Math.max(0, num(node.borderBottomWeight)),
            Math.max(0, num(node.borderLeftWeight)),
          ] as [number, number, number, number])
        : undefined,
      dash: node.dashPattern?.length
        ? node.dashPattern.slice(0, 16).map((d) => Math.max(0, num(d)))
        : undefined,
      effects: effects(node.effects),
      radii: (independent
        ? [
            num(node.rectangleTopLeftCornerRadius),
            num(node.rectangleTopRightCornerRadius),
            num(node.rectangleBottomRightCornerRadius),
            num(node.rectangleBottomLeftCornerRadius),
          ]
        : [all, all, all, all]) as [number, number, number, number],
    };
  };

  const add = (kiwi: KiwiNode, parent: number, parentLayout: boolean) => {
    if (nodes.length >= maxNativeNodes)
      throw new Error("This design has too many layers to import.");
    const index = nodes.length;
    const mask =
      kiwi.mask === true
        ? ((kiwi.maskType === "VECTOR" || kiwi.maskType === "LUMINANCE"
            ? kiwi.maskType
            : "ALPHA") as "ALPHA" | "VECTOR" | "LUMINANCE")
        : undefined;
    const base = {
      id: index,
      parent,
      name: (kiwi.name ?? kiwi.type).slice(0, 200),
      visible: kiwi.visible !== false,
      opacity: clamp01(kiwi.opacity),
      blend: blend(kiwi.blendMode),
      transform: matrix(kiwi.transform),
      width: Math.max(0, num(kiwi.size?.x)),
      height: Math.max(0, num(kiwi.size?.y)),
      mask,
      absolute:
        parentLayout && kiwi.stackPositioning === "ABSOLUTE" ? true : undefined,
      grow:
        parentLayout && num(kiwi.stackChildPrimaryGrow) > 0
          ? num(kiwi.stackChildPrimaryGrow)
          : undefined,
      stretch:
        parentLayout && kiwi.stackChildAlignSelf === "STRETCH"
          ? true
          : undefined,
    };
    switch (kiwi.type) {
      case "TEXT": {
        const style = kiwi.fontName?.style ?? "Regular";
        const { weight, italic } = fontWeightOf(style);
        const lh = kiwi.lineHeight;
        const ls = kiwi.letterSpacing;
        nodes.push({
          type: "TEXT",
          ...base,
          characters: kiwi.characters ?? kiwi.textData?.characters ?? "",
          font: {
            family: (kiwi.fontName?.family ?? "Inter").slice(0, 200),
            style: style.slice(0, 80),
            weight,
            italic,
          },
          size: Math.max(0.1, num(kiwi.fontSize, 14)),
          lineHeight:
            lh && lh.units === "PIXELS"
              ? { unit: "PIXELS", value: num(lh.value) }
              : lh && lh.units === "PERCENT"
                ? { unit: "PERCENT", value: num(lh.value) }
                : lh && lh.units === "RAW"
                  ? { unit: "PERCENT", value: num(lh.value) * 100 }
                  : { unit: "AUTO" },
          letterSpacing:
            ls?.units === "PERCENT"
              ? { unit: "PERCENT", value: num(ls.value) }
              : { unit: "PIXELS", value: num(ls?.value) },
          hAlign:
            kiwi.textAlignHorizontal === "CENTER" ||
            kiwi.textAlignHorizontal === "RIGHT" ||
            kiwi.textAlignHorizontal === "JUSTIFIED"
              ? kiwi.textAlignHorizontal
              : "LEFT",
          vAlign:
            kiwi.textAlignVertical === "CENTER" ||
            kiwi.textAlignVertical === "BOTTOM"
              ? kiwi.textAlignVertical
              : "TOP",
          decoration:
            kiwi.textDecoration === "UNDERLINE" ||
            kiwi.textDecoration === "STRIKETHROUGH"
              ? kiwi.textDecoration
              : "NONE",
          textCase: kiwi.textCase ?? "ORIGINAL",
          ...(kiwi.textTruncation === "ENDING"
            ? { truncation: truncationOf(kiwi.maxLines) }
            : {}),
          fills: paints(kiwi.fillPaints),
          effects: effects(kiwi.effects),
        });
        return;
      }
      case "VECTOR": {
        const blob =
          kiwi.vectorData &&
          document.blobs[kiwi.vectorData.vectorNetworkBlob]?.bytes;
        if (!blob) {
          // A vector without geometry still occupies its bounds as a plain rectangle.
          nodes.push({ type: "RECTANGLE", ...base, ...shapeOf(kiwi) });
          return;
        }
        const normalized = kiwi.vectorData?.normalizedSize;
        const sx =
          normalized && normalized.x > 0 ? base.width / normalized.x : 1;
        const sy =
          normalized && normalized.y > 0 ? base.height / normalized.y : 1;
        let network: NativeVector;
        try {
          network = decodeVectorNetwork(
            blob instanceof Uint8Array ? blob : Uint8Array.from(blob),
            {
              x: sx,
              y: sy,
            },
          );
        } catch {
          nodes.push({ type: "RECTANGLE", ...base, ...shapeOf(kiwi) });
          return;
        }
        nodes.push({
          type: "VECTOR",
          ...base,
          ...shapeOf(kiwi),
          network,
          cap: kiwi.strokeCap,
        });
        return;
      }
      case "ROUNDED_RECTANGLE":
        nodes.push({ type: "RECTANGLE", ...base, ...shapeOf(kiwi) });
        return;
      case "FRAME":
      case "GROUP": {
        const isFrame = kiwi.type === "FRAME";
        const stack = kiwi.stackMode;
        const layout =
          isFrame && (stack === "HORIZONTAL" || stack === "VERTICAL")
            ? ({
                mode: stack,
                spacing: num(kiwi.stackSpacing),
                counterSpacing:
                  kiwi.stackCounterSpacing === undefined
                    ? undefined
                    : num(kiwi.stackCounterSpacing),
                wrap: kiwi.stackWrap === "WRAP",
                padding: [
                  num(kiwi.stackVerticalPadding),
                  num(kiwi.stackPaddingRight),
                  num(kiwi.stackPaddingBottom),
                  num(kiwi.stackHorizontalPadding),
                ],
                primaryAlign: align(kiwi.stackPrimaryAlignItems),
                counterAlign: align(kiwi.stackCounterAlignItems),
                primarySizing: kiwi.stackPrimarySizing?.startsWith(
                  "RESIZE_TO_FIT",
                )
                  ? "AUTO"
                  : "FIXED",
                counterSizing: kiwi.stackCounterSizing?.startsWith(
                  "RESIZE_TO_FIT",
                )
                  ? "AUTO"
                  : "FIXED",
              } as const)
            : undefined;
        nodes.push({
          type: "FRAME",
          ...base,
          ...(isFrame
            ? shapeOf(kiwi)
            : {
                ...shapeOf({
                  ...kiwi,
                  fillPaints: [],
                  strokePaints: [],
                  effects: [],
                }),
              }),
          // Frames clip unless the source frame disabled masking.
          clips: isFrame && kiwi.frameMaskDisabled !== true,
          layout: layout
            ? {
                ...layout,
                padding: [...layout.padding] as [
                  number,
                  number,
                  number,
                  number,
                ],
              }
            : undefined,
        });
        const here = nodes[index];
        const hasLayout = Boolean(layout);
        for (const child of children.get(key(kiwi.guid)) ?? [])
          add(child, index, hasLayout);
        if (here?.type !== "FRAME")
          throw new Error("Invalid native frame state.");
        return;
      }
      default:
        return;
    }
  };

  for (const root of roots) {
    if (root.type !== "FRAME") continue;
    rootIndexes.push(nodes.length);
    add(root, -1, false);
  }
  if (!rootIndexes.length)
    throw new Error("The design contains no importable frame.");

  const scene: NativeScene = {
    version: 1,
    title: (
      options.title ||
      nodes[rootIndexes[0] ?? 0]?.name ||
      "Webpage"
    ).slice(0, 200),
    count: nodes.length,
    roots: rootIndexes,
    assets: assets.map((asset) => ({
      id: asset.id,
      mime: asset.mime,
      size: asset.bytes.length,
    })),
  };
  validateNativeTree(scene, nodes);
  return { scene, nodes, assets };
}
