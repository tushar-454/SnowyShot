import type { FigmaClipboard } from "@figit/dom-to-figma";

export type Layer = FigmaClipboard["nodeChanges"][number];
type FrameLayer = Extract<Layer, { type: "FRAME" }>;
type Paint = NonNullable<FrameLayer["fillPaints"]>[number];
type Blur = Extract<
  NonNullable<FrameLayer["effects"]>[number],
  {
    type: "FOREGROUND_BLUR" | "BACKGROUND_BLUR";
  }
>;
type Shadow = Extract<
  NonNullable<FrameLayer["effects"]>[number],
  { type: "DROP_SHADOW" | "INNER_SHADOW" }
>;

export function solidPaint(
  value: string,
): Extract<Paint, { type: "SOLID" }> | undefined {
  // Chromium serializes legacy sRGB colors to rgb()/rgba().
  const match =
    /^rgba?\((\d+(?:\.\d+)?), (\d+(?:\.\d+)?), (\d+(?:\.\d+)?)(?:, ([\d.]+))?\)$/.exec(
      value,
    );
  if (!match) return undefined;
  const [, r, g, b, alpha = "1"] = match;
  const opacity = Number(alpha);
  if (opacity === 0) return undefined;
  return {
    type: "SOLID",
    color: { r: Number(r) / 255, g: Number(g) / 255, b: Number(b) / 255, a: 1 },
    opacity,
    visible: true,
    blendMode: "NORMAL",
  };
}

export const hasColor = (value: string) =>
  value !== "transparent" &&
  !/^rgba\([^,]+, [^,]+, [^,]+, 0(?:\.0+)?\)$/.test(value);

export function pageCanvas(root: Element) {
  const html = root.ownerDocument.documentElement;
  if (html.localName !== "html") return;
  const css = getComputedStyle(html);
  if (hasColor(css.backgroundColor) || css.backgroundImage !== "none") {
    const paint = solidPaint(css.backgroundColor);
    return {
      paint: root === html ? undefined : paint,
      approximate:
        css.backgroundImage !== "none" ||
        (hasColor(css.backgroundColor) && !paint),
    };
  }
  if (root !== root.ownerDocument.body) return;
  const body = getComputedStyle(root);
  if (
    [css, body].some((style) =>
      /\b(?:layout|paint|content|strict)\b/.test(style.contain),
    )
  )
    return;
  return {
    propagate:
      hasColor(body.backgroundColor) || body.backgroundImage !== "none",
    approximate: body.backgroundImage !== "none",
  };
}

export const filters = (value: string) => {
  // Read whole top-level functions so a URL or a nested argument cannot
  // masquerade as a blur.
  const tokens: string[] = [];
  let rest = value.trim();
  while (rest && rest !== "none") {
    const name = /^[-\w]+\(/.exec(rest);
    if (!name) break;
    let depth = 1;
    let quote = "";
    let i = name[0].length;
    for (; i < rest.length && depth; i++) {
      const c = rest[i];
      if (c === "\\") i++;
      else if (quote) {
        if (c === quote) quote = "";
      } else if (c === '"' || c === "'") quote = c;
      else if (c === "(") depth++;
      else if (c === ")") depth--;
    }
    if (depth) break;
    tokens.push(rest.slice(0, i));
    rest = rest.slice(i).trimStart();
  }
  return tokens;
};

/** Number of comma separated layers in a `background-image` value. */
export function layerCount(value: string) {
  let depth = 0;
  let count = 1;
  for (const char of value) {
    if (char === "(") depth++;
    else if (char === ")") depth--;
    else if (char === "," && depth === 0) count++;
  }
  return count;
}

export const blurPattern = /^blur\((?:(\d*\.?\d+(?:e[+-]?\d+)?)px|0)?\)$/i;

export const backdropFilter = (css: CSSStyleDeclaration) =>
  css.backdropFilter ||
  css.getPropertyValue("-webkit-backdrop-filter") ||
  "none";

export function readBlur(
  css: CSSStyleDeclaration,
  warn: (message: string) => void,
) {
  const effects: Blur[] = [];
  for (const [value, type] of [
    [css.filter, "FOREGROUND_BLUR"],
    [backdropFilter(css), "BACKGROUND_BLUR"],
  ] as const) {
    const tokens = filters(value || "none");
    let sigma = 0;
    let selected = 0;
    let unsupported = false;
    for (const token of tokens) {
      const match = blurPattern.exec(token);
      if (match) {
        // Consecutive Gaussian blurs add variance, regardless of the order.
        sigma = Math.hypot(sigma, Number(match[1] ?? 0));
      } else {
        selected = Math.max(selected, sigma);
        sigma = 0;
        unsupported ||= !(
          type === "FOREGROUND_BLUR" && token.startsWith("drop-shadow(")
        );
      }
    }
    // Figit's clipboard radius is twice the CSS Gaussian sigma.
    const radius = Math.max(selected, sigma) * 2;
    if (radius > 0 && radius <= 1_000_000)
      effects.push({ type, radius, visible: true });
    if (
      unsupported ||
      radius > 1_000_000 ||
      (radius > 0 && tokens.some((token) => !blurPattern.test(token)))
    )
      warn("Some CSS filter effects may differ in Figma.");
  }
  if (effects.length > 1) {
    warn(
      "Figma supports one blur per layer. A layer with both CSS blurs kept its Layer Blur.",
    );
    effects.pop();
  }
  return effects;
}

export const glassFill = solidPaint("rgba(255, 255, 255, 0.001)")!;

export const length = (value: string, basis?: number) => {
  const match = /^(-?\d+(?:\.\d+)?)(px|%)$/.exec(value);
  if (!match) return;
  if (match[2] === "px") return Number(match[1]);
  if (basis !== undefined) return (Number(match[1]) * basis) / 100;
};

function offset(start: string, end: string, basis: number, size: number) {
  const first = length(start, basis);
  const last = length(end, basis);
  // Chromium returns both used insets for laid-out pseudo-elements.
  if (first !== undefined) return first;
  if (last !== undefined) return basis - last - size;
}

export type Decoration = Pick<
  FrameLayer,
  | "name"
  | "size"
  | "transform"
  | "opacity"
  | "fillPaints"
  | "strokePaints"
  | "strokeWeight"
  | "cornerRadius"
  | "effects"
> & {
  /** CSS z-index for positioned generated boxes. */
  zIndex?: number;
  raster?: Blob;
};

function simpleBoxShadow(value: string): Shadow | undefined {
  const match =
    /^(rgba?\([^()]+\)) (-?[\d.]+)px (-?[\d.]+)px ([\d.]+)px (-?[\d.]+)px$/.exec(
      value,
    );
  if (!match?.[1]) return;
  const [, colorText, x, y, blur, spread] = match;
  const paint = solidPaint(colorText);
  if (!paint) return;
  return {
    type: "DROP_SHADOW",
    color: { ...paint.color, a: paint.opacity },
    offset: { x: Number(x), y: Number(y) },
    radius: Number(blur),
    spread: Number(spread),
    visible: true,
    blendMode: "NORMAL",
    showShadowBehindNode: false,
  };
}

export function decoration(
  element: Element,
  host: CSSStyleDeclaration,
  pseudo: "::before" | "::after",
  warn: (message: string) => void,
  computed: CSSStyleDeclaration = getComputedStyle(element, pseudo),
  rasterPaint = false,
): Decoration | undefined {
  const css = computed;
  if (
    ["none", "normal"].includes(css.content) ||
    css.display === "none" ||
    css.visibility !== "visible" ||
    css.opacity === "0"
  )
    return;

  const unsupported = () => {
    warn("Some CSS-generated pseudo-elements were omitted.");
    return undefined;
  };
  const zIndex = css.zIndex === "auto" ? 0 : Number(css.zIndex);
  const shadow = rasterPaint ? undefined : simpleBoxShadow(css.boxShadow);
  const transparentHost =
    !hasColor(host.backgroundColor) && host.backgroundImage === "none";
  if (
    !['""', "''"].includes(css.content) ||
    css.position !== "absolute" ||
    host.position === "static" ||
    !Number.isSafeInteger(zIndex) ||
    (zIndex < 0 &&
      host.isolation !== "isolate" &&
      host.zIndex === "auto" &&
      !transparentHost) ||
    backdropFilter(css) !== "none" ||
    css.maskImage !== "none" ||
    css.clipPath !== "none" ||
    css.mixBlendMode !== "normal" ||
    css.rotate !== "none" ||
    css.scale !== "none" ||
    css.margin !== "0px" ||
    filters(css.filter).some((token) => !blurPattern.test(token))
  )
    return unsupported();
  if (
    !rasterPaint &&
    (css.backgroundImage !== "none" || (css.boxShadow !== "none" && !shadow))
  )
    return unsupported();

  const px = (value: string) => length(value) ?? -1;
  const rawWidth = px(css.width);
  const rawHeight = px(css.height);
  const top = px(css.borderTopWidth);
  const right = px(css.borderRightWidth);
  const bottom = px(css.borderBottomWidth);
  const left = px(css.borderLeftWidth);
  const pt = px(css.paddingTop);
  const pr = px(css.paddingRight);
  const pb = px(css.paddingBottom);
  const pl = px(css.paddingLeft);
  if (
    [rawWidth, rawHeight, top, right, bottom, left, pt, pr, pb, pl].some(
      (n) => n < 0,
    )
  )
    return unsupported();
  const width =
    rawWidth + (css.boxSizing === "border-box" ? 0 : left + right + pl + pr);
  const height =
    rawHeight + (css.boxSizing === "border-box" ? 0 : top + bottom + pt + pb);
  if (!width || !height || width > 100_000 || height > 100_000)
    return unsupported();
  const x = offset(css.left, css.right, element.clientWidth, width);
  const y = offset(css.top, css.bottom, element.clientHeight, height);
  if (x === undefined || y === undefined) return unsupported();

  const translate = css.translate === "none" ? [] : css.translate.split(/\s+/);
  const tx = length(translate[0] ?? "0px", width);
  const ty = length(translate[1] ?? "0px", height);
  const view = element.ownerDocument.defaultView;
  if (!view || tx === undefined || ty === undefined || translate.length > 2)
    return unsupported();
  if (css.transform !== "none" && !/^matrix\(/.test(css.transform))
    return unsupported();
  const matrix = new view.DOMMatrixReadOnly(
    css.transform === "none" ? undefined : css.transform,
  );
  if (
    !matrix.is2D ||
    matrix.a !== 1 ||
    matrix.b !== 0 ||
    matrix.c !== 0 ||
    matrix.d !== 1
  )
    return unsupported();

  const fill = rasterPaint ? undefined : solidPaint(css.backgroundColor);
  if (!rasterPaint && !fill && hasColor(css.backgroundColor))
    return unsupported();
  const stroke =
    !rasterPaint && top ? solidPaint(css.borderTopColor) : undefined;
  if (
    !rasterPaint &&
    (top !== right ||
      top !== bottom ||
      top !== left ||
      (top &&
        (!stroke ||
          css.borderStyle !== "solid" ||
          css.borderRightColor !== css.borderTopColor ||
          css.borderBottomColor !== css.borderTopColor ||
          css.borderLeftColor !== css.borderTopColor)))
  )
    return unsupported();
  if (!rasterPaint && !fill && !stroke && !shadow) return;
  const radius = rasterPaint
    ? 0
    : length(css.borderTopLeftRadius, Math.min(width, height));
  if (
    radius === undefined ||
    (!rasterPaint &&
      [
        css.borderTopRightRadius,
        css.borderBottomRightRadius,
        css.borderBottomLeftRadius,
      ].some((value) => value !== css.borderTopLeftRadius))
  )
    return unsupported();
  const m02 = x + (length(host.borderLeftWidth) ?? 0) + tx + matrix.e;
  const m12 = y + (length(host.borderTopWidth) ?? 0) + ty + matrix.f;
  if (
    [m02, m12].some(
      (value) => !Number.isFinite(value) || Math.abs(value) > 1_000_000,
    )
  )
    return unsupported();
  return {
    name: pseudo,
    size: { x: width, y: height },
    transform: {
      m00: 1,
      m01: 0,
      m02,
      m10: 0,
      m11: 1,
      m12,
    },
    fillPaints: fill ? [fill] : [],
    strokePaints: stroke ? [stroke] : [],
    strokeWeight: rasterPaint ? 0 : top,
    cornerRadius: Math.min(radius, width / 2, height / 2),
    opacity: Number(css.opacity),
    effects: [...(shadow ? [shadow] : []), ...readBlur(css, warn)],
    zIndex,
  };
}
