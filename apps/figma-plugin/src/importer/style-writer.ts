import type { NativeBundle, NativeNode } from "@snowyshot/engine/native";
import type { ImportOptions } from "../shared/messages";
import { ImportCancelled } from "./cancel";
import type { Tracker } from "./rollback";

export interface DesignSystemContext {
  api: PluginAPI;
  bundle: NativeBundle;
  created: SceneNode[];
  options: ImportOptions;
  tracker: Tracker;
  warn(message: string): void;
  hashes: ReadonlyMap<number, string>;
  /**
   * Called between slow Figma calls: throws `ImportCancelled` when the job was
   * cancelled and yields to the host now and then so messages can flush.
   */
  tick(): Promise<void>;
}

export interface DesignSystemResult {
  colors: number;
  text: number;
  variables: number;
  components: number;
}

const hex = (n: number) =>
  Math.round(n * 255)
    .toString(16)
    .padStart(2, "0")
    .toUpperCase();
const colorKey = (c: { r: number; g: number; b: number }, a: number) =>
  `#${hex(c.r)}${hex(c.g)}${hex(c.b)}${a < 0.995 ? hex(a) : ""}`;

type Fillable = FrameNode | RectangleNode | TextNode | VectorNode;
const isFillable = (node: SceneNode | undefined): node is Fillable =>
  node?.type === "FRAME" ||
  node?.type === "RECTANGLE" ||
  node?.type === "TEXT" ||
  node?.type === "VECTOR";

function solidOf(node: Fillable) {
  const fills = node.fills;
  if (typeof fills === "symbol" || !Array.isArray(fills)) return undefined;
  const visible = (fills as readonly Paint[]).filter(
    (p) => p.visible !== false,
  );
  const only = visible.length === 1 ? visible[0] : undefined;
  return only?.type === "SOLID" && (fills as readonly Paint[]).length === 1
    ? only
    : undefined;
}

/** Recurring values worth turning into reusable styles or variables. */
function recurring<T>(
  counts: Map<string, { value: T; count: number }>,
  min: number,
  max: number,
) {
  return [...counts.values()]
    .filter((entry) => entry.count >= min)
    .sort((a, b) => b.count - a.count)
    .slice(0, max);
}

export async function applyDesignSystem(
  ctx: DesignSystemContext,
): Promise<DesignSystemResult> {
  const result: DesignSystemResult = {
    colors: 0,
    text: 0,
    variables: 0,
    components: 0,
  };
  const { options } = ctx;
  if (
    !options.colorStyles &&
    !options.textStyles &&
    !options.variables &&
    !options.components
  )
    return result;

  const appliedStyle = new Set<string>();
  if (options.colorStyles) {
    try {
      result.colors = await colorStyles(ctx, appliedStyle);
    } catch (error) {
      if (error instanceof ImportCancelled) throw error;
      ctx.warn(
        `Color styles could not be created: ${(error as Error).message?.slice(0, 100)}`,
      );
    }
  }
  if (options.textStyles) {
    try {
      result.text = await textStyles(ctx);
    } catch (error) {
      if (error instanceof ImportCancelled) throw error;
      ctx.warn(
        `Text styles could not be created: ${(error as Error).message?.slice(0, 100)}`,
      );
    }
  }
  if (options.variables) {
    try {
      result.variables = await variables(ctx, appliedStyle);
    } catch (error) {
      if (error instanceof ImportCancelled) throw error;
      ctx.warn(
        `Variables are not available in this file: ${(error as Error).message?.slice(0, 100)}`,
      );
    }
  }
  if (options.components) {
    try {
      result.components = await components(ctx);
    } catch (error) {
      if (error instanceof ImportCancelled) throw error;
      ctx.warn(
        `Components could not be created: ${(error as Error).message?.slice(0, 100)}`,
      );
    }
  }
  return result;
}

async function colorStyles(ctx: DesignSystemContext, applied: Set<string>) {
  const { api, created } = ctx;
  const counts = new Map<
    string,
    { value: { r: number; g: number; b: number; a: number }; count: number }
  >();
  const holders = new Map<string, Fillable[]>();
  for (const node of created) {
    if (!isFillable(node)) continue;
    const paint = solidOf(node);
    if (!paint) continue;
    const a = paint.opacity ?? 1;
    const key = colorKey(paint.color, a);
    const entry = counts.get(key) ?? { value: { ...paint.color, a }, count: 0 };
    entry.count++;
    counts.set(key, entry);
    const list = holders.get(key) ?? [];
    list.push(node);
    holders.set(key, list);
  }
  const wanted = recurring(counts, 2, 40);
  if (!wanted.length) return 0;

  const existing = new Map<string, PaintStyle>();
  for (const style of await api.getLocalPaintStylesAsync()) {
    const only = style.paints.length === 1 ? style.paints[0] : undefined;
    if (only?.type === "SOLID")
      existing.set(colorKey(only.color, only.opacity ?? 1), style);
  }
  let made = 0;
  for (const { value } of wanted) {
    const key = colorKey(value, value.a);
    let style = existing.get(key);
    if (!style) {
      style = api.createPaintStyle();
      style.name = `Imported/${key}`;
      style.paints = [
        {
          type: "SOLID",
          color: { r: value.r, g: value.g, b: value.b },
          opacity: value.a,
        },
      ];
      ctx.tracker.style(style);
      made++;
    }
    for (const node of holders.get(key) ?? []) {
      await ctx.tick();
      await node.setFillStyleIdAsync(style.id);
      applied.add(node.id);
    }
  }
  return made;
}

async function textStyles(ctx: DesignSystemContext) {
  const { api, created } = ctx;
  const sig = (n: TextNode) => {
    const font = n.fontName;
    if (typeof font === "symbol" || typeof n.fontSize === "symbol")
      return undefined;
    const lh = typeof n.lineHeight === "symbol" ? undefined : n.lineHeight;
    const ls =
      typeof n.letterSpacing === "symbol" ? undefined : n.letterSpacing;
    return JSON.stringify([font.family, font.style, n.fontSize, lh, ls]);
  };
  const groups = new Map<string, TextNode[]>();
  for (const node of created) {
    if (node.type !== "TEXT") continue;
    const key = sig(node);
    if (!key) continue;
    const list = groups.get(key) ?? [];
    list.push(node);
    groups.set(key, list);
  }
  const wanted = [...groups.entries()]
    .filter(([, list]) => list.length >= 2)
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, 30);
  if (!wanted.length) return 0;
  const existing = new Map<string, TextStyle>();
  for (const style of await api.getLocalTextStylesAsync()) {
    existing.set(
      JSON.stringify([
        style.fontName.family,
        style.fontName.style,
        style.fontSize,
        style.lineHeight,
        style.letterSpacing,
      ]),
      style,
    );
  }
  let made = 0;
  for (const [key, list] of wanted) {
    const sample = list[0];
    if (!sample) continue;
    let style = existing.get(key);
    if (!style) {
      style = api.createTextStyle();
      const font = sample.fontName as FontName;
      style.name = `Imported/${String(sample.fontSize)} ${font.family} ${font.style}`;
      style.fontName = font;
      style.fontSize = sample.fontSize as number;
      style.lineHeight = sample.lineHeight as LineHeight;
      style.letterSpacing = sample.letterSpacing as LetterSpacing;
      ctx.tracker.style(style);
      made++;
    }
    for (const node of list) {
      await ctx.tick();
      await node.setTextStyleIdAsync(style.id);
    }
  }
  return made;
}

async function variables(ctx: DesignSystemContext, appliedStyles: Set<string>) {
  const { api, created, bundle } = ctx;
  const colorCounts = new Map<
    string,
    { value: { r: number; g: number; b: number; a: number }; count: number }
  >();
  const colorHolders = new Map<string, Fillable[]>();
  const spaceCounts = new Map<string, { value: number; count: number }>();
  const radiusCounts = new Map<string, { value: number; count: number }>();
  const spaceHolders = new Map<
    string,
    { node: FrameNode; field: VariableBindableNodeField }[]
  >();
  const radiusHolders = new Map<string, FrameNode[]>();

  bundle.nodes.forEach((spec, index) => {
    const node = created[index];
    if (!node) return;
    if (isFillable(node) && !appliedStyles.has(node.id)) {
      const paint = solidOf(node);
      if (paint) {
        const a = paint.opacity ?? 1;
        const key = colorKey(paint.color, a);
        const entry = colorCounts.get(key) ?? {
          value: { ...paint.color, a },
          count: 0,
        };
        entry.count++;
        colorCounts.set(key, entry);
        const list = colorHolders.get(key) ?? [];
        list.push(node);
        colorHolders.set(key, list);
      }
    }
    if (spec.type === "FRAME" && node.type === "FRAME") {
      if (spec.layout) {
        const fields: [number, VariableBindableNodeField][] = [
          [spec.layout.spacing, "itemSpacing"],
          [spec.layout.padding[0], "paddingTop"],
          [spec.layout.padding[1], "paddingRight"],
          [spec.layout.padding[2], "paddingBottom"],
          [spec.layout.padding[3], "paddingLeft"],
        ];
        for (const [value, field] of fields) {
          if (
            value <= 0 ||
            (field === "itemSpacing" &&
              spec.layout.primaryAlign === "SPACE_BETWEEN")
          )
            continue;
          const key = String(value);
          const entry = spaceCounts.get(key) ?? { value, count: 0 };
          entry.count++;
          spaceCounts.set(key, entry);
          const list = spaceHolders.get(key) ?? [];
          list.push({ node, field });
          spaceHolders.set(key, list);
        }
      }
      const [a, b, c, d] = spec.radii;
      if (a > 0 && a === b && b === c && c === d && a < 200) {
        const key = String(a);
        const entry = radiusCounts.get(key) ?? { value: a, count: 0 };
        entry.count++;
        radiusCounts.set(key, entry);
        const list = radiusHolders.get(key) ?? [];
        list.push(node);
        radiusHolders.set(key, list);
      }
    }
  });

  const colors = recurring(colorCounts, 2, 40);
  const spaces = recurring(spaceCounts, 3, 16);
  const radii = recurring(radiusCounts, 3, 12);
  if (!colors.length && !spaces.length && !radii.length) return 0;

  const existing = new Set(
    (await api.variables.getLocalVariableCollectionsAsync()).map((c) => c.name),
  );
  let name = "SnowyShot Import";
  for (let n = 2; existing.has(name); n++) name = `SnowyShot Import ${n}`;
  const collection = api.variables.createVariableCollection(name);
  ctx.tracker.collection(collection);
  const mode = collection.modes[0]?.modeId;
  if (!mode) throw new Error("The variable collection has no mode.");
  let made = 0;
  const make = (
    varName: string,
    type: VariableResolvedDataType,
    value: VariableValue,
  ) => {
    const variable = api.variables.createVariable(varName, collection, type);
    variable.setValueForMode(mode, value);
    made++;
    return variable;
  };
  for (const { value } of colors) {
    const key = colorKey(value, value.a);
    const variable = make(`color/${key}`, "COLOR", value);
    for (const node of colorHolders.get(key) ?? []) {
      const paint = solidOf(node);
      if (paint)
        node.fills = [
          api.variables.setBoundVariableForPaint(paint, "color", variable),
        ];
    }
  }
  for (const { value } of spaces) {
    const variable = make(`space/${value}`, "FLOAT", value);
    for (const { node, field } of spaceHolders.get(String(value)) ?? [])
      node.setBoundVariable(field, variable);
  }
  for (const { value } of radii) {
    const variable = make(`radius/${value}`, "FLOAT", value);
    for (const node of radiusHolders.get(String(value)) ?? []) {
      for (const field of [
        "topLeftRadius",
        "topRightRadius",
        "bottomRightRadius",
        "bottomLeftRadius",
      ] as const)
        node.setBoundVariable(field, variable);
    }
  }
  return made;
}

// ---- components -------------------------------------------------------------

const round = (n: number) => Math.round(n * 10) / 10;

/** Structural signature that ignores text content but keeps every visual property. */
function signature(
  index: number,
  nodes: NativeNode[],
  kids: Map<number, number[]>,
  budget: { n: number },
): string | undefined {
  const spec = nodes[index];
  if (!spec || ++budget.n > 80) return undefined;
  const common = [
    spec.type,
    round(spec.width),
    round(spec.height),
    spec.opacity,
    spec.visible,
    spec.blend,
  ];
  if (spec.type === "TEXT") {
    return JSON.stringify([
      ...common,
      spec.font,
      spec.size,
      spec.lineHeight,
      spec.letterSpacing,
      spec.hAlign,
      spec.fills,
      spec.decoration,
    ]);
  }
  const visual =
    spec.type === "VECTOR"
      ? [spec.fills, spec.strokes, spec.strokeWeight, spec.network]
      : [
          spec.fills,
          spec.strokes,
          spec.strokeWeight,
          spec.radii,
          spec.effects,
          spec.type === "FRAME" ? [spec.clips, spec.layout] : 0,
        ];
  const children: (string | undefined)[] = (kids.get(index) ?? []).map(
    (child) => signature(child, nodes, kids, budget),
  );
  if (children.includes(undefined)) return undefined;
  return JSON.stringify([...common, ...visual, children]);
}

async function components(ctx: DesignSystemContext) {
  const { api, created, bundle } = ctx;
  const { nodes } = bundle;
  const kids = new Map<number, number[]>();
  nodes.forEach((n, i) => {
    if (n.parent >= 0) kids.set(n.parent, [...(kids.get(n.parent) ?? []), i]);
  });
  const pageArea = Math.max(
    1,
    ...bundle.scene.roots.map(
      (r) => (nodes[r]?.width ?? 0) * (nodes[r]?.height ?? 0),
    ),
  );
  const groups = new Map<string, number[]>();
  nodes.forEach((spec, i) => {
    if (spec.type !== "FRAME" || spec.parent < 0 || !kids.get(i)?.length)
      return;
    if (spec.width * spec.height > pageArea * 0.25 || spec.mask) return;
    const sig = signature(i, nodes, kids, { n: 0 });
    if (!sig) return;
    const list = groups.get(sig) ?? [];
    list.push(i);
    groups.set(sig, list);
  });
  const claimed = new Set<number>();
  const inside = (i: number, root: number) => {
    for (
      let cur = nodes[i]?.parent ?? -1;
      cur >= 0;
      cur = nodes[cur]?.parent ?? -1
    )
      if (cur === root) return true;
    return false;
  };
  let made = 0;
  // Larger structures first, so a card is preferred over the icon inside it.
  const candidates = [...groups.values()]
    .filter((list) => list.length >= 3)
    .sort(
      (a, b) =>
        (nodes[b[0] ?? 0]?.width ?? 0) * (nodes[b[0] ?? 0]?.height ?? 0) -
        (nodes[a[0] ?? 0]?.width ?? 0) * (nodes[a[0] ?? 0]?.height ?? 0),
    )
    .slice(0, 24);
  for (const list of candidates) {
    const members = list.filter(
      (i) => ![...claimed].some((c) => c === i || inside(i, c) || inside(c, i)),
    );
    if (members.length < 3) continue;
    const firstIndex = members[0];
    const first = firstIndex === undefined ? undefined : created[firstIndex];
    if (!first || first.type !== "FRAME") continue;
    const parent = first.parent;
    if (!parent || !("insertChild" in parent)) continue;
    const baseName =
      (nodes[firstIndex ?? 0]?.name || "Component")
        .replace(/[^\w /-]/g, "")
        .slice(0, 40) || "Component";
    const component = api.createComponentFromNode(first);
    component.name = `Component/${baseName}`;
    made++;
    for (const index of members.slice(1)) {
      const original = created[index];
      if (
        !original ||
        original.type !== "FRAME" ||
        !original.parent ||
        !("insertChild" in original.parent)
      )
        continue;
      const holder = original.parent;
      const at = holder.children.indexOf(original);
      const instance = component.createInstance();
      holder.insertChild(at, instance);
      instance.x = original.x;
      instance.y = original.y;
      instance.layoutAlign = original.layoutAlign;
      instance.layoutGrow = original.layoutGrow;
      if (original.layoutPositioning === "ABSOLUTE")
        instance.layoutPositioning = "ABSOLUTE";
      // Text content is the one thing that legitimately differs.
      const from = original.findAll((n) => n.type === "TEXT") as TextNode[];
      const to = instance.findAll((n) => n.type === "TEXT") as TextNode[];
      from.forEach((text, k) => {
        const target = to[k];
        if (target && target.characters !== text.characters)
          target.characters = text.characters;
      });
      instance.name = original.name;
      original.remove();
    }
    members.forEach((m) => claimed.add(m));
  }
  return made;
}
