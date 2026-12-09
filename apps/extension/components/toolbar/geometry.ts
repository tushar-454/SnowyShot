import { useEffect, useState } from "react";

export type Box = { x: number; y: number; width: number; height: number };

/** The iframe that hosts an element's document, when it is not the page. */
export function frameOf(element: Element) {
  if (element.ownerDocument === document) return null;
  const frame = element.ownerDocument.defaultView?.frameElement;
  return frame && frame.ownerDocument === document
    ? (frame as HTMLIFrameElement)
    : null;
}

/** The element's box in the page viewport, scaled when it sits in a device frame. */
export function viewportBox(element: Element): Box & { scale: number } {
  const own = element.getBoundingClientRect();
  const frame = frameOf(element);
  if (!frame)
    return {
      x: own.x,
      y: own.y,
      width: own.width,
      height: own.height,
      scale: 1,
    };
  const outer = frame.getBoundingClientRect();
  const scale = frame.clientWidth ? outer.width / frame.clientWidth : 1;
  return {
    x: outer.x + own.x * scale,
    y: outer.y + own.y * scale,
    width: own.width * scale,
    height: own.height * scale,
    scale,
  };
}

export const round = (value: number) => Math.round(value * 10) / 10;

/** Re-renders when the given elements move, resize or scroll. */
export function useLayoutTick(elements: Element[]) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!elements.length) return;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => tick((value) => value + 1));
    };
    const observer = new ResizeObserver(update);
    const views = new Set<Window>([window]);
    for (const element of elements) {
      observer.observe(element);
      const view = element.ownerDocument.defaultView;
      if (view) views.add(view);
    }
    for (const view of views) {
      view.addEventListener("scroll", update, true);
      view.addEventListener("resize", update);
    }
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      for (const view of views) {
        view.removeEventListener("scroll", update, true);
        view.removeEventListener("resize", update);
      }
    };
  }, [elements]);
}

function weightName(weight: string, style: string) {
  const value = Number.parseInt(weight, 10);
  const names: Record<number, string> = {
    100: "Thin",
    200: "ExtraLight",
    300: "Light",
    400: "Regular",
    500: "Medium",
    600: "SemiBold",
    700: "Bold",
    800: "ExtraBold",
    900: "Black",
  };
  const name = names[Math.round(value / 100) * 100] ?? weight;
  return /italic|oblique/.test(style) ? `${name} Italic` : name;
}

export function fontFacts(element: Element) {
  const view = element.ownerDocument.defaultView ?? window;
  const css = view.getComputedStyle(element);
  const family =
    css.fontFamily
      .split(",")[0]
      ?.trim()
      .replace(/^["']|["']$/g, "") || "System";
  const size = round(Number.parseFloat(css.fontSize) || 0);
  return {
    family,
    weight: weightName(css.fontWeight, css.fontStyle),
    size,
    declarations: [
      `font-family: ${css.fontFamily};`,
      `font-size: ${css.fontSize};`,
      `font-weight: ${css.fontWeight};`,
      `font-style: ${css.fontStyle};`,
      `line-height: ${css.lineHeight};`,
      `letter-spacing: ${css.letterSpacing};`,
      `color: ${css.color};`,
    ].join("\n"),
  };
}

/** True when the element directly contains visible text. */
export function hasText(element: Element) {
  for (const node of element.childNodes)
    if (node.nodeType === 3 && node.textContent?.trim()) return true;
  return false;
}
