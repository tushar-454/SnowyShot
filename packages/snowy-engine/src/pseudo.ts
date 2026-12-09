import {
  markerText,
  parseContent,
  parseQuotes,
  resolveContent,
  type ContentToken,
} from "./generated";
import { hasColor, length } from "./fidelity";
import type { BoxSpec, TextSpec } from "./synthetic";
import { textStyle } from "./synthetic";

const px = (value: string) => Number.parseFloat(value) || 0;

export interface PseudoEnv {
  counter: (name: string) => number[];
  level: number;
  warn: (message: string) => void;
  /** Already computed pseudo-element styles, to avoid reading them twice. */
  styles?: Partial<Record<"::before" | "::after", CSSStyleDeclaration>>;
}

interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

const rectOf = (rect: DOMRect | Rect): Rect => ({
  left: rect.left,
  top: rect.top,
  right: rect.right,
  bottom: rect.bottom,
  width: rect.width,
  height: rect.height,
});

/** Rect of the first rendered in-flow content of `host` (a text line or a child box). */
function contentEdge(host: Element, last: boolean): Rect | undefined {
  const nodes = Array.from(host.childNodes);
  if (last) nodes.reverse();
  for (const node of nodes) {
    if (node.nodeType === Node.TEXT_NODE) {
      if (!node.textContent?.trim()) continue;
      const range = host.ownerDocument.createRange();
      range.selectNodeContents(node);
      const rects = Array.from(range.getClientRects()).filter(
        (rect) => rect.width > 0 && rect.height > 0,
      );
      const rect = last ? rects.at(-1) : rects[0];
      if (rect) return rectOf(rect);
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      const element = node as Element;
      const css = getComputedStyle(element);
      if (
        css.display === "none" ||
        css.position === "absolute" ||
        css.position === "fixed" ||
        css.float !== "none"
      )
        continue;
      const rect = element.getBoundingClientRect();
      if (rect.width > 0 || rect.height > 0) return rectOf(rect);
    }
  }
  return undefined;
}

function boxSpec(
  css: CSSStyleDeclaration,
  insets: { left: number; top: number; right: number; bottom: number },
  explicit: { width?: number; height?: number },
): BoxSpec | undefined {
  const fill = hasColor(css.backgroundColor) ? css.backgroundColor : undefined;
  const strokeWeight =
    css.borderTopStyle !== "none" ? px(css.borderTopWidth) : 0;
  const stroke =
    strokeWeight && hasColor(css.borderTopColor)
      ? css.borderTopColor
      : undefined;
  if (!fill && !stroke) return undefined;
  const radius = length(css.borderTopLeftRadius) ?? 0;
  return {
    ...insets,
    ...explicit,
    fill,
    stroke,
    strokeWeight: stroke ? strokeWeight : 0,
    radius,
    opacity: Number(css.opacity) || 1,
  };
}

function placeInFlow(
  host: Element,
  hostCss: CSSStyleDeclaration,
  which: "::before" | "::after",
  css: CSSStyleDeclaration,
  outer: { width: number; height: number },
  rect: DOMRect,
) {
  const ml = px(css.marginLeft);
  const mr = px(css.marginRight);
  const mt = px(css.marginTop);
  const mb = px(css.marginBottom);
  const bl = px(hostCss.borderLeftWidth);
  const bt = px(hostCss.borderTopWidth);
  const contentLeft = bl + px(hostCss.paddingLeft);
  const contentTop = bt + px(hostCss.paddingTop);
  const contentWidth =
    rect.width -
    contentLeft -
    px(hostCss.borderRightWidth) -
    px(hostCss.paddingRight);
  const contentHeight =
    rect.height -
    contentTop -
    px(hostCss.borderBottomWidth) -
    px(hostCss.paddingBottom);
  const before = which === "::before";
  const blockLevel =
    !/^inline/.test(css.display) || /flex|grid/.test(hostCss.display);
  let x: number;
  let y: number;
  if (blockLevel) {
    const column =
      /flex/.test(hostCss.display) &&
      hostCss.flexDirection.startsWith("column");
    if (/flex|grid/.test(hostCss.display) && !column) {
      const edge = contentEdge(host, !before);
      x = before
        ? contentLeft + ml
        : edge
          ? edge.right - rect.left + px(hostCss.columnGap) + ml
          : contentLeft + contentWidth - outer.width - mr;
      y =
        hostCss.alignItems === "center"
          ? contentTop + (contentHeight - outer.height) / 2
          : contentTop + mt;
    } else {
      x = contentLeft + ml;
      y = before
        ? contentTop + mt
        : contentTop + contentHeight - outer.height - mb;
      if (!before) {
        const edge = contentEdge(host, true);
        if (edge && !column) y = edge.bottom - rect.top + mt;
      }
    }
  } else {
    const edge = contentEdge(host, !before);
    if (edge) {
      x = before
        ? edge.left - rect.left - outer.width - mr
        : edge.right - rect.left + ml;
      y = edge.top - rect.top + (edge.height - outer.height) / 2;
    } else {
      const align = hostCss.textAlign;
      x = contentLeft + ml;
      if (align === "center")
        x = contentLeft + (contentWidth - outer.width) / 2;
      else if (align === "right" || align === "end")
        x = contentLeft + contentWidth - outer.width - mr;
      y =
        contentTop +
        mt +
        Math.max(0, (px(hostCss.lineHeight) || outer.height) - outer.height) /
          2;
    }
  }
  return { x, y };
}

/** Border-box position of a pseudo-element relative to its host's border box. */
export function pseudoPosition(
  element: Element,
  hostCss: CSSStyleDeclaration,
  which: "::before" | "::after",
  css: CSSStyleDeclaration,
  outer: { width: number; height: number },
  rect: DOMRect,
) {
  if (css.position === "absolute" || css.position === "fixed") {
    const left = length(css.left);
    const right = length(css.right);
    const top = length(css.top);
    const bottom = length(css.bottom);
    const padW =
      rect.width - px(hostCss.borderLeftWidth) - px(hostCss.borderRightWidth);
    const padH =
      rect.height - px(hostCss.borderTopWidth) - px(hostCss.borderBottomWidth);
    const ox =
      left !== undefined
        ? left
        : right !== undefined
          ? padW - right - outer.width - px(css.marginRight)
          : 0;
    const oy =
      top !== undefined
        ? top
        : bottom !== undefined
          ? padH - bottom - outer.height - px(css.marginBottom)
          : 0;
    return {
      x: px(hostCss.borderLeftWidth) + ox + px(css.marginLeft),
      y: px(hostCss.borderTopWidth) + oy + px(css.marginTop),
    };
  }
  return placeInFlow(element, hostCss, which, css, outer, rect);
}

/** Text specs for a host's `::before`, `::after` and list marker. */
export function pseudoSpecs(
  element: Element,
  hostCss: CSSStyleDeclaration,
  scope: Element,
  env: PseudoEnv,
): TextSpec[] {
  const specs: TextSpec[] = [];
  const quotes = parseQuotes(hostCss.quotes);
  const resolve = (tokens: ContentToken[]) =>
    resolveContent(
      tokens,
      {
        counter: env.counter,
        level: env.level,
        quotes: (level) =>
          quotes[Math.min(level, quotes.length - 1)] ?? ["“", "”"],
      },
      (token) => {
        if (token.type !== "url")
          env.warn(
            "Some generated content (images, gradients) was not converted.",
          );
      },
    );
  for (const which of ["::before", "::after"] as const) {
    const css = env.styles?.[which] ?? getComputedStyle(element, which);
    const raw = css.content;
    if (
      raw === "none" ||
      raw === "normal" ||
      css.display === "none" ||
      css.visibility === "hidden" ||
      css.opacity === "0"
    )
      continue;
    const tokens = parseContent(raw);
    if (tokens.some((token) => token.type === "url")) continue; // handled as an image
    const text = resolve(tokens);
    const absolute = css.position === "absolute" || css.position === "fixed";
    if (!text) continue; // empty boxes are decorations (fidelity.ts)
    const bl = px(css.borderLeftWidth);
    const bt = px(css.borderTopWidth);
    const br = px(css.borderRightWidth);
    const bb = px(css.borderBottomWidth);
    const pl = px(css.paddingLeft);
    const pt = px(css.paddingTop);
    const pr = px(css.paddingRight);
    const pb = px(css.paddingBottom);
    const insets = {
      left: bl + pl,
      top: bt + pt,
      right: br + pr,
      bottom: bb + pb,
    };
    const explicitWidth = length(css.width);
    const explicitHeight = length(css.height);
    const borderBox = css.boxSizing === "border-box";
    const box = boxSpec(css, insets, {
      width:
        explicitWidth === undefined
          ? undefined
          : explicitWidth + (borderBox ? 0 : insets.left + insets.right),
      height:
        explicitHeight === undefined
          ? undefined
          : explicitHeight + (borderBox ? 0 : insets.top + insets.bottom),
    });
    const wrapWidth =
      explicitWidth !== undefined
        ? Math.max(
            1,
            explicitWidth - (borderBox ? insets.left + insets.right : 0),
          )
        : css.display === "block" && !absolute
          ? Math.max(
              1,
              element.getBoundingClientRect().width -
                px(hostCss.paddingLeft) -
                px(hostCss.paddingRight) -
                px(hostCss.borderLeftWidth) -
                px(hostCss.borderRightWidth) -
                px(css.marginLeft) -
                px(css.marginRight),
            )
          : undefined;
    specs.push({
      host: element,
      scope,
      id: which,
      text,
      style: textStyle(css),
      width: wrapWidth,
      name: which,
      box,
      place(size, rect) {
        const outer = {
          width: box?.width ?? size.width + insets.left + insets.right,
          height: box?.height ?? size.height + insets.top + insets.bottom,
        };
        const at = pseudoPosition(element, hostCss, which, css, outer, rect);
        return { x: at.x + insets.left, y: at.y + insets.top };
      },
    });
  }
  if (hostCss.display === "list-item" && hostCss.listStyleType !== "none") {
    const marker = getComputedStyle(element, "::marker");
    const text = markerText(hostCss.listStyleType, ordinalOf(element));
    if (
      text &&
      marker.visibility !== "hidden" &&
      marker.contentVisibility !== "hidden"
    ) {
      specs.push({
        host: element,
        scope,
        id: "::marker",
        text,
        style: textStyle(marker),
        name: "::marker",
        place(size, rect) {
          const edge = contentEdge(element, false);
          const lh = px(hostCss.lineHeight) || size.height;
          if (edge) {
            return {
              x: edge.left - rect.left - size.width,
              y: edge.top - rect.top + Math.max(0, (lh - size.height) / 2),
            };
          }
          return {
            x:
              px(hostCss.borderLeftWidth) +
              px(hostCss.paddingLeft) -
              size.width,
            y: px(hostCss.borderTopWidth) + px(hostCss.paddingTop),
          };
        },
      });
    }
  }
  return specs;
}

/** The ordinal an ordered-list item displays. */
function ordinalOf(item: Element): number {
  const parent = item.parentElement;
  if (!parent || parent.localName !== "ol") {
    const value = Number(item.getAttribute("value"));
    return Number.isFinite(value) && item.hasAttribute("value") ? value : 1;
  }
  const list = parent as HTMLOListElement;
  const items = Array.from(parent.children).filter(
    (child) => getComputedStyle(child).display === "list-item",
  );
  const step = list.reversed ? -1 : 1;
  let value = list.reversed
    ? Number.isFinite(Number(parent.getAttribute("start"))) &&
      parent.hasAttribute("start")
      ? Number(parent.getAttribute("start"))
      : items.length
    : parent.hasAttribute("start")
      ? Number(parent.getAttribute("start")) || 1
      : 1;
  for (const child of items) {
    if (child.hasAttribute("value"))
      value = Number(child.getAttribute("value")) || value;
    if (child === item) return value;
    value += step;
  }
  return value;
}
