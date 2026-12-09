import { converter, parse, wcagContrast, formatHex, rgb } from "culori";
import type { Rect } from "./messages";

/** The page element under an event. Works for elements in same-origin frames. */
export function deepTarget(event: Event) {
  const element = event
    .composedPath()
    .find((item): item is Element => (item as Node).nodeType === 1);
  return element && !element.closest("[data-snowyshot-host]")
    ? element
    : undefined;
}

export const boxProperties = ["padding", "margin"] as const;
const step = ["Top", "Right", "Bottom", "Left"] as const;

export function inspectBox(element: Element) {
  const css = getComputedStyle(element);
  const rect = element.getBoundingClientRect();
  const read = (property: (typeof boxProperties)[number]) =>
    step.map((side) => Number.parseFloat(css[`${property}${side}`]) || 0) as [
      number,
      number,
      number,
      number,
    ];
  return {
    margins: read("margin"),
    padding: read("padding"),
    width: rect.width,
    height: rect.height,
    display: css.display,
    gap: css.gap,
    columnGap: css.columnGap,
    rowGap: css.rowGap,
    grid: css.gridTemplateColumns,
  };
}

export function spacing(a: Rect, b: Rect) {
  return {
    horizontal: Math.max(0, b.x - a.x - a.width, a.x - b.x - b.width),
    vertical: Math.max(0, b.y - a.y - a.height, a.y - b.y - b.height),
  };
}

export function computedCss(element: Element, properties?: string[]) {
  const css = getComputedStyle(element);
  return (properties ?? [...css])
    .map((property) => [property, css.getPropertyValue(property)] as const)
    .filter(([, value]) => value);
}

export const typography = [
  "font-family",
  "font-style",
  "font-size",
  "font-weight",
  "line-height",
  "letter-spacing",
  "word-spacing",
  "text-align",
  "text-decoration-line",
  "font-variant-ligatures",
  "color",
  "direction",
];

const toRgb = converter("rgb");

export function contrast(foreground: string, background: string) {
  const fg = toRgb(parse(foreground));
  const bg = toRgb(parse(background));
  if (!fg || !bg) return null;
  const base = {
    mode: "rgb" as const,
    r: bg.r * (bg.alpha ?? 1) + 1 - (bg.alpha ?? 1),
    g: bg.g * (bg.alpha ?? 1) + 1 - (bg.alpha ?? 1),
    b: bg.b * (bg.alpha ?? 1) + 1 - (bg.alpha ?? 1),
  };
  return wcagContrast(
    {
      mode: "rgb",
      r: fg.r * (fg.alpha ?? 1) + base.r * (1 - (fg.alpha ?? 1)),
      g: fg.g * (fg.alpha ?? 1) + base.g * (1 - (fg.alpha ?? 1)),
      b: fg.b * (fg.alpha ?? 1) + base.b * (1 - (fg.alpha ?? 1)),
    },
    base,
  );
}

export function elementColors(element: Element) {
  const foreground = getComputedStyle(element).color;
  let background = "";
  for (let node: Element | null = element; node;) {
    const css = getComputedStyle(node);
    if (
      css.opacity !== "1" ||
      css.mixBlendMode !== "normal" ||
      css.filter !== "none" ||
      css.backdropFilter !== "none"
    )
      return { foreground, background: "" };
    if (!background) {
      if (css.backgroundImage !== "none") return { foreground, background: "" };
      const paint = rgb(css.backgroundColor);
      const alpha = paint ? (paint.alpha ?? 1) : 0;
      if (alpha > 0 && alpha < 1) return { foreground, background: "" };
      if (alpha >= 1) background = css.backgroundColor;
    }
    const root = node.getRootNode();
    node =
      node.parentElement ?? (root instanceof ShadowRoot ? root.host : null);
  }
  return {
    foreground,
    background:
      background ||
      (matchMedia("(prefers-color-scheme: dark)").matches ? "" : "white"),
  };
}

export async function designTokens(doc: Document, signal: AbortSignal) {
  const colors = new Map<string, number>();
  const spacing = new Set<string>();
  const fonts = new Set<string>();
  const radii = new Set<string>();
  const custom: Record<string, string> = Object.create(null);
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_ELEMENT, {
    acceptNode: (node) =>
      (node as Element).matches(
        "[data-snowyshot-host],script,style,noscript,template",
      )
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT,
  });
  let count = 0;
  for (
    let item = walker.nextNode();
    item && count < 5000;
    item = walker.nextNode(), count++
  ) {
    signal.throwIfAborted();
    if (count && count % 200 === 0)
      await new Promise((resolve) => setTimeout(resolve, 0));
    const css = getComputedStyle(item as Element);
    if (css.display === "none") continue;
    for (const value of [css.color, css.backgroundColor, css.borderTopColor]) {
      const color = toRgb(parse(value));
      if (color && color.alpha !== 0) {
        const hex = formatHex(color);
        colors.set(hex, (colors.get(hex) ?? 0) + 1);
      }
    }
    for (const value of [
      css.paddingTop,
      css.paddingRight,
      css.columnGap,
      css.rowGap,
      css.marginBlockStart,
    ]) {
      if (value.endsWith("px") && Number.parseFloat(value)) spacing.add(value);
    }
    if (css.borderTopLeftRadius !== "0px") radii.add(css.borderTopLeftRadius);
    fonts.add(css.fontFamily);
  }
  for (const [property, value] of computedCss(doc.documentElement)) {
    if (property.startsWith("--")) custom[property] = value.trim();
  }
  return {
    colors: [...colors.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 100)
      .map(([color]) => color),
    spacing: [...spacing].sort(
      (a, b) => Number.parseFloat(a) - Number.parseFloat(b),
    ),
    fonts: [...fonts],
    radii: [...radii],
    custom,
  };
}
