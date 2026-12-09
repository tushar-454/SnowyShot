/**
 * A small in-memory model of the Figma Plugin API used by SnowyShot's
 * importer. It is a MOCK: it records what the importer asks for and does not
 * lay anything out. Passing tests against it do not prove Figma rendering.
 */

type Listener = (...args: unknown[]) => void;

export class MockNode {
  static next = 1;
  static allowUnloadedFonts = false;
  /** Lets tests hold an async call open to cancel at a precise point. */
  /** Bytes of every image created through `createImage`, keyed by hash. */
  static images = new Map<string, Uint8Array>();
  static gates: { fonts?: Promise<void>; vectors?: Promise<void> } = {};
  id = `${MockNode.next++}:1`;
  removed = false;
  parent: MockNode | null = null;
  children: MockNode[] = [];
  name = "";
  visible = true;
  opacity = 1;
  blendMode = "PASS_THROUGH";
  x = 0;
  y = 0;
  width = 100;
  height = 100;
  rotation = 0;
  relativeTransform: number[][] | undefined;
  fills: unknown = [];
  strokes: unknown[] = [];
  effects: unknown[] = [];
  props: Record<string, unknown> = {};
  [key: string]: unknown;
  constructor(public type: string) {}
  appendChild(child: MockNode) {
    child.parent?.children.splice(child.parent.children.indexOf(child), 1);
    child.parent = this;
    this.children.push(child);
  }
  insertChild(index: number, child: MockNode) {
    child.parent?.children.splice(child.parent.children.indexOf(child), 1);
    child.parent = this;
    this.children.splice(index, 0, child);
  }
  remove() {
    this.removed = true;
    this.parent?.children.splice(this.parent.children.indexOf(this), 1);
    this.parent = null;
  }
  resize(w: number, h: number) {
    if (w < 0.01 || h < 0.01)
      throw new Error("Resize requires dimensions >= 0.01");
    this.width = w;
    this.height = h;
  }
  findAll(predicate: (node: MockNode) => boolean): MockNode[] {
    const out: MockNode[] = [];
    const walk = (n: MockNode) => {
      for (const c of n.children) {
        if (predicate(c)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  async setFillStyleIdAsync(id: string) {
    this.props.fillStyleId = id;
  }
  async setTextStyleIdAsync(id: string) {
    this.props.textStyleId = id;
  }
  setBoundVariable(field: string, variable: { id: string }) {
    (this.props.bound ??= {} as Record<string, string>) as Record<
      string,
      string
    >;
    (this.props.bound as Record<string, string>)[field] = variable.id;
  }
  static hangVectors = false;
  async setVectorNetworkAsync(network: unknown) {
    if (MockNode.hangVectors) return new Promise<never>(() => {});
    await MockNode.gates.vectors;
    this.props.vectorNetwork = network;
    // Figma sizes a vector node to the bounds of its network. The size the
    // importer asked for is kept so tests can check the two agree.
    this.props.requestedSize = [this.width, this.height];
    const vertices =
      (network as { vertices?: { x: number; y: number }[] }).vertices ?? [];
    if (vertices.length) {
      const xs = vertices.map((v) => v.x);
      const ys = vertices.map((v) => v.y);
      this.width = Math.max(...xs) - Math.min(...xs);
      this.height = Math.max(...ys) - Math.min(...ys);
    }
  }
  createInstance() {
    const instance = new MockNode("INSTANCE");
    instance.width = this.width;
    instance.height = this.height;
    instance.name = this.name;
    instance.props.main = this.id;
    instance.children = this.children.map((c) => {
      const copy = Object.assign(new MockNode(c.type), c, {
        id: `${MockNode.next++}:1`,
        children: [],
        parent: instance,
      });
      return copy;
    });
    return instance;
  }
}

const settable = [
  "textAutoResize",
  "textTruncation",
  "maxLines",
  "characters",
  "fontName",
  "fontSize",
  "lineHeight",
  "letterSpacing",
  "textAlignHorizontal",
  "textAlignVertical",
  "textDecoration",
  "textCase",
  "layoutMode",
  "itemSpacing",
  "paddingTop",
  "paddingRight",
  "paddingBottom",
  "paddingLeft",
  "primaryAxisAlignItems",
  "counterAxisAlignItems",
  "primaryAxisSizingMode",
  "counterAxisSizingMode",
  "layoutWrap",
  "counterAxisSpacing",
  "layoutAlign",
  "layoutGrow",
  "layoutPositioning",
  "clipsContent",
  "cornerRadius",
  "topLeftRadius",
  "topRightRadius",
  "bottomRightRadius",
  "bottomLeftRadius",
  "strokeWeight",
  "strokeAlign",
  "strokeTopWeight",
  "strokeRightWeight",
  "strokeBottomWeight",
  "strokeLeftWeight",
  "dashPattern",
  "strokeCap",
  "isMask",
];
// Plain data properties so tests can read them back directly.
for (const key of settable) {
  Object.defineProperty(MockNode.prototype, key, {
    get(this: MockNode) {
      return this.props[key];
    },
    set(this: MockNode, value: unknown) {
      if (key === "fontName") {
        const font = value as { family: string; style: string };
        if (
          !loaded.has(`${font.family}|${font.style}`) &&
          !MockNode.allowUnloadedFonts
        )
          throw new Error(
            `Cannot set font ${font.family} ${font.style}: font is not loaded`,
          );
      }
      this.props[key] = value;
      if (key === "characters" || key === "fontSize") {
        const text = this.props.characters as string | undefined;
        if (
          this.type === "TEXT" &&
          this.props.textAutoResize !== "NONE" &&
          this.props.textAutoResize !== "HEIGHT"
        )
          this.width =
            (text?.length ?? 0) * ((this.props.fontSize as number) ?? 14) * 0.5;
      }
    },
    configurable: true,
  });
}
const loaded = new Set<string>();

export interface MockOptions {
  fonts?: { family: string; style: string }[];
  failFonts?: string[];
  /** Page content that exists before the import. */
  existing?: { x: number; y: number; width: number; height: number }[];
  /** Holds font loading or vector writes open until `release()` is called. */
  gate?: "fonts" | "vectors";
  /** Makes the final zoom step throw, to exercise rollback from the UI. */
  failAtEnd?: boolean;
  /** Families whose `loadFontAsync` never settles (a hung Figma call). */
  hangFonts?: string[];
  /** Families whose `loadFontAsync` resolves only after this many ms. */
  lateFonts?: Record<string, number>;
  /** Makes `listAvailableFontsAsync` hang or reject. */
  listFonts?: "hang" | "reject";
  /** Throws while creating the nth node of a type (0-based). */
  throwOnCreate?: { type: "FRAME" | "TEXT" | "RECTANGLE"; index: number };
  /** Makes `setVectorNetworkAsync` never settle. */
  hangVectors?: boolean;
}

export const defaultFonts = [
  ...["Regular", "Italic", "Medium", "SemiBold", "Bold", "Bold Italic"].map(
    (style) => ({ family: "Inter", style }),
  ),
  ...["Regular", "Bold", "SemiBold", "Italic"].map((style) => ({
    family: "Noto Sans",
    style,
  })),
  ...["Regular", "Bold"].map((style) => ({
    family: "Noto Sans Bengali",
    style,
  })),
];

export function createMockFigma(options: MockOptions = {}) {
  MockNode.next = 1;
  MockNode.gates = {};
  MockNode.hangVectors = options.hangVectors ?? false;
  MockNode.images = new Map();
  let release = () => {};
  if (options.gate) {
    MockNode.gates[options.gate] = new Promise<void>(
      (resolve) => (release = resolve),
    );
  }
  loaded.clear();
  const page = new MockNode("PAGE");
  page.name = "Page 1";
  const doc = new MockNode("DOCUMENT");
  doc.appendChild(page);
  for (const box of options.existing ?? []) {
    const frame = new MockNode("FRAME");
    Object.assign(frame, box);
    page.appendChild(frame);
  }
  const styles: MockNode[] = [];
  const log: string[] = [];
  let selection: MockNode[] = [];
  const storage = new Map<string, unknown>();
  const events: Record<string, Listener[]> = {};
  const created: Record<string, number> = {};
  const node = (type: string) => () => {
    const seen = (created[type] = (created[type] ?? -1) + 1);
    if (
      options.throwOnCreate?.type === type &&
      options.throwOnCreate.index === seen
    )
      throw new Error(`Simulated ${type} creation failure`);
    const n = new MockNode(type);
    n.fills =
      type === "TEXT"
        ? [{ type: "SOLID", color: { r: 0, g: 0, b: 0 } }]
        : [{ type: "SOLID", color: { r: 1, g: 1, b: 1 } }];
    return n;
  };
  const registry = new Map<string, MockNode>();
  const track = (factory: () => MockNode) => () => {
    const n = factory();
    registry.set(n.id, n);
    return n;
  };
  const api = {
    mixed: Symbol("mixed"),
    root: doc,
    get currentPage() {
      return page;
    },
    showUI(html: string, opts: unknown) {
      log.push(`showUI ${JSON.stringify(opts)}`);
      void html;
    },
    ui: {
      onmessage: undefined as undefined | ((message: unknown) => void),
      postMessage(message: unknown) {
        (api as unknown as { __toUi: (m: unknown) => void }).__toUi?.(message);
      },
      resize() {},
    },
    clientStorage: {
      getAsync: async (k: string) => storage.get(k),
      setAsync: async (k: string, v: unknown) => void storage.set(k, v),
    },
    viewport: {
      center: { x: 0, y: 0 },
      zoom: 1,
      scrollAndZoomIntoView(nodes: MockNode[]) {
        if (options.failAtEnd) throw new Error("Simulated Figma failure");
        log.push(`zoom ${nodes.map((n) => n.id).join(",")}`);
      },
    },
    createFrame: track(() => Object.assign(node("FRAME")(), {})),
    createRectangle: track(node("RECTANGLE")),
    createText: track(() => {
      const t = node("TEXT")();
      t.props.textAutoResize = "WIDTH_AND_HEIGHT";
      t.props.fontName = { family: "Inter", style: "Regular" };
      return t;
    }),
    createVector: track(node("VECTOR")),
    createComponentFromNode(n: MockNode) {
      n.type = "COMPONENT";
      return n;
    },
    createImage(bytes: Uint8Array) {
      if (!bytes.length) throw new Error("Invalid image");
      const hash = Array.from(bytes.subarray(0, 4)).join("") + bytes.length;
      MockNode.images.set(hash, bytes.slice());
      return { hash };
    },
    createPaintStyle() {
      const s = new MockNode("PAINT_STYLE");
      styles.push(s);
      return s;
    },
    createTextStyle() {
      const s = new MockNode("TEXT_STYLE");
      styles.push(s);
      return s;
    },
    getLocalPaintStylesAsync: async () => [],
    getLocalTextStylesAsync: async () => [],
    variables: {
      getLocalVariableCollectionsAsync: async () => [],
      createVariableCollection(name: string) {
        const c = new MockNode("COLLECTION");
        c.name = name;
        (c as unknown as { modes: unknown[] }).modes = [{ modeId: "m1" }];
        return c;
      },
      createVariable(name: string) {
        const v = new MockNode("VARIABLE");
        v.name = name;
        (v as unknown as { setValueForMode: () => void }).setValueForMode =
          () => {};
        return v;
      },
      setBoundVariableForPaint: (paint: object) => ({ ...paint, bound: true }),
    },
    async listAvailableFontsAsync() {
      if (options.listFonts === "hang") return new Promise<never>(() => {});
      if (options.listFonts === "reject")
        throw new Error("Simulated font list failure");
      return (options.fonts ?? defaultFonts).map((fontName) => ({ fontName }));
    },
    async loadFontAsync(font: { family: string; style: string }) {
      if (options.hangFonts?.includes(font.family))
        return new Promise<never>(() => {});
      const late = options.lateFonts?.[font.family];
      if (late !== undefined)
        await new Promise((resolve) => setTimeout(resolve, late));
      await MockNode.gates.fonts;
      if (options.failFonts?.includes(font.family))
        throw new Error("font failed");
      if (
        !(options.fonts ?? defaultFonts).some(
          (f) => f.family === font.family && f.style === font.style,
        )
      )
        throw new Error(`Unknown font ${font.family} ${font.style}`);
      loaded.add(`${font.family}|${font.style}`);
    },
    commitUndo() {
      log.push("commitUndo");
    },
    notify(message: string) {
      log.push(`notify ${message}`);
    },
    closePlugin() {
      log.push("closePlugin");
    },
    on(event: string, cb: Listener) {
      (events[event] ??= []).push(cb);
    },
    async getNodeByIdAsync(id: string) {
      return registry.get(id) ?? null;
    },
  };
  Object.defineProperty(page, "selection", {
    get: () => selection,
    set: (value: MockNode[]) => {
      selection = value;
    },
  });
  return { api, page, log, styles, events, release: () => release() };
}

export type MockFigma = ReturnType<typeof createMockFigma>;

export function dump(node: MockNode, depth = 0): unknown {
  return {
    id: node.id,
    type: node.type,
    name: node.name,
    x: node.x,
    y: node.y,
    w: node.width,
    h: node.height,
    props: node.props,
    opacity: node.opacity,
    visible: node.visible,
    fills: node.fills,
    strokes: node.strokes,
    effects: node.effects,
    children: depth > 40 ? [] : node.children.map((c) => dump(c, depth + 1)),
  };
}
