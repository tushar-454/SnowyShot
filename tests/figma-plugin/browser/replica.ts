import type { TreeNode } from "./support";

/**
 * Draws the imported layer tree back as plain HTML so it can be compared with
 * the original page. This checks the SCENE (geometry, paints, text, vectors)
 * the importer hands to Figma. It is NOT Figma's renderer: Figma's text
 * shaping, auto layout and gradient handling are not exercised here.
 */

type Paint = {
  type: string;
  color?: { r: number; g: number; b: number };
  opacity?: number;
  visible?: boolean;
  imageHash?: string;
  scaleMode?: string;
  gradientTransform?: number[][];
  gradientStops?: {
    position: number;
    color: { r: number; g: number; b: number; a: number };
  }[];
};
type Effect = {
  type: string;
  color?: { r: number; g: number; b: number; a: number };
  offset?: { x: number; y: number };
  radius: number;
  spread?: number;
  visible?: boolean;
};
type Node = Omit<TreeNode, "fills" | "strokes" | "effects" | "children"> & {
  fills?: Paint[];
  strokes?: Paint[];
  effects?: Effect[];
  children?: Node[];
};

const px = (n: unknown) => `${Number(n) || 0}px`;
const channel = (v: number) => Math.round(v * 255);
const rgba = (c: { r: number; g: number; b: number }, a = 1) =>
  `rgba(${channel(c.r)},${channel(c.g)},${channel(c.b)},${a})`;

function gradientDef(paint: Paint, w: number, h: number, ref = "g") {
  const m = paint.gradientTransform ?? [
    [1, 0, 0],
    [0, 1, 0],
  ];
  const [[a, b, c], [d, e, f]] = m as [number[], number[]];
  const det = a! * e! - b! * d!;
  if (!det) return "";
  // gradientTransform maps node space (0..1) to gradient space; invert it.
  const ia = e! / det;
  const ib = -d! / det;
  const ic = -b! / det;
  const id = a! / det;
  const ie = (b! * f! - e! * c!) / det;
  const iff = (d! * c! - a! * f!) / det;
  // gradient space -> node units -> pixels
  const fixed = `matrix(${ia * w} ${ib * h} ${ic * w} ${id * h} ${ie * w} ${iff * h})`;
  const stops = (paint.gradientStops ?? [])
    .map(
      (s) =>
        `<stop offset="${s.position}" stop-color="${rgba(s.color)}" stop-opacity="${s.color.a * (paint.opacity ?? 1)}"/>`,
    )
    .join("");
  const grad =
    paint.type === "GRADIENT_LINEAR"
      ? `<linearGradient id="${ref}" gradientUnits="userSpaceOnUse" x1="0" y1="0.5" x2="1" y2="0.5" gradientTransform="${fixed}">${stops}</linearGradient>`
      : `<radialGradient id="${ref}" gradientUnits="userSpaceOnUse" cx="0.5" cy="0.5" r="0.5" gradientTransform="${fixed}">${stops}</radialGradient>`;
  return grad;
}

function gradientSvg(paint: Paint, w: number, h: number) {
  const grad = gradientDef(paint, w, h);
  if (!grad) return undefined;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs>${grad}</defs><rect width="${w}" height="${h}" fill="url(#g)"/></svg>`;
  return `url('data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}')`;
}

function backgrounds(
  fills: Paint[] | undefined,
  w: number,
  h: number,
  images: Record<string, string>,
) {
  const layers: string[] = [];
  for (const paint of [...(fills ?? [])].reverse()) {
    if (paint.visible === false) continue;
    if (paint.type === "SOLID" && paint.color) {
      const c = rgba(paint.color, paint.opacity ?? 1);
      layers.push(`linear-gradient(${c},${c})`);
    } else if (paint.type.startsWith("GRADIENT")) {
      const g = gradientSvg(paint, w, h);
      if (g) layers.push(g);
    } else if (
      paint.type === "IMAGE" &&
      paint.imageHash &&
      images[paint.imageHash]
    ) {
      const mode = paint.scaleMode;
      const size =
        mode === "FIT"
          ? "contain"
          : mode === "FILL"
            ? "cover"
            : mode === "TILE"
              ? "auto"
              : "100% 100%";
      layers.push(
        `url('data:image/png;base64,${images[paint.imageHash]}') ${mode === "TILE" ? "0 0" : "center"}/${size} ${mode === "TILE" ? "repeat" : "no-repeat"}`,
      );
    }
  }
  return layers.length ? `background:${layers.join(",")};` : "";
}

function shadows(node: Node, strokeInset: string) {
  const out: string[] = [];
  if (strokeInset) out.push(strokeInset);
  for (const e of node.effects ?? []) {
    if (e.visible === false || !e.color) continue;
    if (e.type === "DROP_SHADOW" || e.type === "INNER_SHADOW")
      out.push(
        `${e.type === "INNER_SHADOW" ? "inset " : ""}${px(e.offset?.x)} ${px(e.offset?.y)} ${px(e.radius)} ${px(e.spread)} ${rgba(e.color, e.color.a)}`,
      );
  }
  return out.length ? `box-shadow:${out.join(",")};` : "";
}

function radius(p: Record<string, unknown>) {
  const tl = p.topLeftRadius ?? p.cornerRadius ?? 0;
  const tr = p.topRightRadius ?? p.cornerRadius ?? 0;
  const br = p.bottomRightRadius ?? p.cornerRadius ?? 0;
  const bl = p.bottomLeftRadius ?? p.cornerRadius ?? 0;
  return `border-radius:${px(tl)} ${px(tr)} ${px(br)} ${px(bl)};`;
}

function position(n: Node) {
  const t = n.props.relativeTransform as number[][] | undefined;
  if (t) {
    const [[a, b, tx], [c, d, ty]] = t as [number[], number[]];
    return `left:0;top:0;transform-origin:0 0;transform:matrix(${a},${c},${b},${d},${tx},${ty});`;
  }
  return `left:${px(n.x)};top:${px(n.y)};`;
}

type Network = {
  vertices: { x: number; y: number }[];
  segments: {
    start: number;
    end: number;
    tangentStart: { x: number; y: number };
    tangentEnd: { x: number; y: number };
  }[];
  regions?: { loops: number[][] }[];
};

function vectorPath(net: Network) {
  const curve = (i: number) => {
    const s = net.segments[i]!;
    const a = net.vertices[s.start]!;
    const b = net.vertices[s.end]!;
    return `C${a.x + s.tangentStart.x} ${a.y + s.tangentStart.y} ${b.x + s.tangentEnd.x} ${b.y + s.tangentEnd.y} ${b.x} ${b.y}`;
  };
  const used = new Set<number>();
  let d = "";
  // Closed regions are drawn as continuous loops so they fill correctly.
  for (const region of net.regions ?? []) {
    for (const loop of region.loops) {
      const first = net.segments[loop[0] ?? -1];
      if (!first) continue;
      const start = net.vertices[first.start]!;
      d += `M${start.x} ${start.y}`;
      for (const i of loop) {
        d += curve(i);
        used.add(i);
      }
      d += "Z";
    }
  }
  net.segments.forEach((s, i) => {
    if (used.has(i)) return;
    const a = net.vertices[s.start]!;
    d += `M${a.x} ${a.y}${curve(i)}`;
  });
  return d;
}

let gradientCount = 0;

function render(n: Node, images: Record<string, string>): string {
  const p = n.props;
  if (n.visible === false) return "";
  const opacity =
    typeof n.opacity === "number" && n.opacity !== 1
      ? `opacity:${n.opacity};`
      : "";
  const base = `position:absolute;${position(n)}width:${px(n.w)};height:${px(n.h)};${opacity}`;
  if (n.type === "TEXT") {
    const style = String(
      (p.fontName as { style?: string } | undefined)?.style ?? "Regular",
    );
    const lh = p.lineHeight as { unit: string; value?: number } | undefined;
    const ls = p.letterSpacing as { unit: string; value: number } | undefined;
    const color = (n.fills ?? []).find(
      (f) => f.type === "SOLID" && f.visible !== false,
    );
    const align = String(p.textAlignHorizontal ?? "LEFT")
      .toLowerCase()
      .replace("justified", "justify");
    const nowrap = p.textAutoResize === "WIDTH_AND_HEIGHT";
    return `<div style="${base}font-family:sans-serif;font-size:${px(p.fontSize)};font-weight:${/bold/i.test(style) ? 700 : 400};font-style:${/italic/i.test(style) ? "italic" : "normal"};${
      lh?.unit === "PIXELS"
        ? `line-height:${px(lh.value)};`
        : lh?.unit === "PERCENT"
          ? `line-height:${(lh.value ?? 100) / 100};`
          : ""
    }${ls ? `letter-spacing:${ls.unit === "PIXELS" ? px(ls.value) : `${(ls.value / 100) * Number(p.fontSize)}px`};` : ""}text-align:${align};white-space:${nowrap ? "pre" : "pre-wrap"};color:${color?.color ? rgba(color.color, color.opacity ?? 1) : "#000"};${
      p.textDecoration === "UNDERLINE"
        ? "text-decoration:underline;"
        : p.textDecoration === "STRIKETHROUGH"
          ? "text-decoration:line-through;"
          : ""
    }">${String(p.characters ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")}</div>`;
  }
  if (n.type === "VECTOR") {
    const net = p.vectorNetwork as Network | undefined;
    if (!net) return "";
    const fill = (n.fills ?? []).find((f) => f.visible !== false);
    const stroke = (n.strokes ?? []).find((f) => f.visible !== false);
    const gid = `g${++gradientCount}`;
    const def = fill?.type.startsWith("GRADIENT")
      ? gradientDef(fill, n.w, n.h, gid)
      : "";
    const fillColor = def
      ? `url(#${gid})`
      : fill?.type === "SOLID" && fill.color
        ? rgba(fill.color, fill.opacity ?? 1)
        : fill?.gradientStops?.[0]
          ? rgba(fill.gradientStops[0].color)
          : "none";
    return `<svg xmlns="http://www.w3.org/2000/svg" style="${base}overflow:visible" width="${n.w}" height="${n.h}"><defs>${def}</defs><path d="${vectorPath(net)}" fill="${fillColor}" ${
      stroke?.color
        ? `stroke="${rgba(stroke.color, stroke.opacity ?? 1)}" stroke-width="${p.strokeWeight ?? 1}"`
        : ""
    } stroke-linecap="${String(p.strokeCap ?? "NONE") === "ROUND" ? "round" : "butt"}"/></svg>`;
  }
  const stroke = (n.strokes ?? []).find((s) => s.visible !== false && s.color);
  const weight = Number(p.strokeWeight ?? 0);
  const sided = ["Top", "Right", "Bottom", "Left"].map(
    (s) => p[`stroke${s}Weight`],
  );
  let border = "";
  let inset = "";
  if (stroke?.color && (weight > 0 || sided.some((v) => v !== undefined))) {
    const c = rgba(stroke.color, stroke.opacity ?? 1);
    if (sided.some((v) => v !== undefined))
      border = `box-sizing:border-box;border-style:solid;border-color:${c};border-width:${sided.map((v) => px(v ?? 0)).join(" ")};`;
    else inset = `inset 0 0 0 ${px(weight)} ${c}`;
  }
  const blur = (n.effects ?? []).find(
    (e) => e.type === "LAYER_BLUR" && e.visible !== false,
  );
  const kids = (n.children ?? []).map((c) => render(c, images)).join("");
  return `<div style="${base}${backgrounds(n.fills, n.w, n.h, images)}${radius(p)}${border}${shadows(n, inset)}${p.clipsContent ? "overflow:hidden;" : ""}${blur ? `filter:blur(${blur.radius / 2}px);` : ""}">${kids}</div>`;
}

export function replicaHtml(
  root: TreeNode,
  images: Record<string, string>,
  lang = "en",
) {
  const r: Node = {
    ...(root as unknown as Node),
    x: 0,
    y: 0,
    props: { ...root.props, relativeTransform: undefined },
  };
  return `<!doctype html><html lang="${lang}"><body style="margin:0;background:#fff"><div style="position:relative;width:${root.w}px;height:${root.h}px;overflow:hidden">${render(r, images)}</div></body></html>`;
}
