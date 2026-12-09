import {
  canvasBlob,
  readPageResource,
  svgToPng,
  urlPattern,
} from "./resources";
import type { ResourcePolicy } from "./resources";

/**
 * Local raster fallback. The element is cloned with every computed style
 * written inline, wrapped in an SVG `foreignObject`, decoded as an image and
 * drawn to a canvas. Nothing is sent anywhere and the live page is never
 * modified. Used only where a native editable layer is not possible.
 */

export interface RasterOptions {
  /** Draw only the element's own box (backgrounds), not its content. */
  boxOnly?: boolean;
  /** With `boxOnly`, keep the border (border-image) instead of making it transparent. */
  keepBorder?: boolean;
  /** Maximum number of descendants to inline before giving up. */
  maxNodes?: number;
  /**
   * Draw the element with its CSS transform, sized to the transformed bounding
   * box. Without it the element is drawn flat at its layout size.
   */
  keepTransform?: boolean;
  /** Pixel ratio of the output (capped). */
  scale?: number;
}

const xhtml = "http://www.w3.org/1999/xhtml";

const styleText = (css: CSSStyleDeclaration) => {
  let text = "";
  for (let i = 0; i < css.length; i++) {
    const name = css.item(i);
    text += `${name}:${css.getPropertyValue(name)};`;
  }
  return text;
};

async function dataUrl(
  url: string,
  policy: Pick<ResourcePolicy, "signal" | "localFile">,
) {
  const blob = await readPageResource(url, policy);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${blob.type || "application/octet-stream"};base64,${btoa(binary)}`;
}

/** Replaces `url(...)` references with in-memory data URLs. Failures become `none`. */
async function inlineUrls(
  value: string,
  base: string,
  policy: Pick<ResourcePolicy, "signal" | "localFile">,
) {
  let out = "";
  let last = 0;
  for (const match of value.matchAll(urlPattern)) {
    out += value.slice(last, match.index);
    const raw = match[1] ?? match[2] ?? match[3] ?? "";
    let replacement = "none";
    try {
      replacement = `url("${await dataUrl(new URL(raw, base).href, policy)}")`;
    } catch {
      policy.signal.throwIfAborted();
    }
    out += replacement;
    last = match.index + match[0].length;
  }
  return out + value.slice(last);
}

async function inlineTree(
  source: Element,
  target: Element,
  policy: Pick<ResourcePolicy, "signal" | "localFile">,
  budget: { nodes: number; max: number },
  boxOnly: boolean,
  root: boolean,
  keepBorder = false,
  place?: { left: number; top: number },
) {
  policy.signal.throwIfAborted();
  if (++budget.nodes > budget.max)
    throw new Error("Too many elements to rasterize.");
  const css = getComputedStyle(source);
  let text = styleText(css);
  if (root) {
    text += place
      ? `position:absolute;margin:0;left:${place.left}px;top:${place.top}px;right:auto;bottom:auto;opacity:1;visibility:visible;`
      : "position:static;margin:0;transform:none;translate:none;rotate:none;scale:none;left:auto;top:auto;right:auto;bottom:auto;opacity:1;visibility:visible;";
    if (boxOnly)
      text += `box-shadow:none;outline:none;filter:none;mask:none;clip-path:none;${
        keepBorder
          ? ""
          : "border-top-color:transparent;border-right-color:transparent;border-bottom-color:transparent;border-left-color:transparent;"
      }`;
  }
  const background = css.backgroundImage;
  if (background.includes("url("))
    text += `background-image:${await inlineUrls(background, source.baseURI, policy)};`;
  target.setAttribute("style", text);
  for (const attribute of Array.from(target.attributes))
    if (/^on/i.test(attribute.name)) target.removeAttribute(attribute.name);
  const tag = source.localName;
  if (tag === "img") {
    const image = source as HTMLImageElement;
    try {
      target.setAttribute(
        "src",
        await dataUrl(image.currentSrc || image.src, policy),
      );
    } catch {
      policy.signal.throwIfAborted();
      try {
        target.setAttribute(
          "src",
          URL.createObjectURL(
            await canvasBlob(image, image.naturalWidth, image.naturalHeight),
          ),
        );
      } catch {
        target.removeAttribute("src");
      }
    }
    target.removeAttribute("srcset");
    target.removeAttribute("loading");
  } else if (tag === "canvas") {
    const canvas = source as HTMLCanvasElement;
    const image = document.createElementNS(xhtml, "img");
    try {
      image.setAttribute("src", canvas.toDataURL("image/png"));
    } catch {
      /* A tainted canvas has no pixels to copy. */
    }
    image.setAttribute("style", text);
    target.replaceWith(image);
    return;
  } else if (tag === "input" || tag === "textarea" || tag === "select") {
    if (tag === "textarea")
      target.textContent = (source as HTMLTextAreaElement).value;
    else if (tag === "input") {
      const input = source as HTMLInputElement;
      if (input.type === "checkbox" || input.type === "radio") {
        if (input.checked) target.setAttribute("checked", "");
        else target.removeAttribute("checked");
      } else
        target.setAttribute(
          "value",
          input.type === "password" ? "" : input.value,
        );
    } else {
      const select = source as HTMLSelectElement;
      Array.from(target.querySelectorAll("option")).forEach((option, index) => {
        if (select.options[index]?.selected)
          option.setAttribute("selected", "");
        else option.removeAttribute("selected");
      });
    }
  }
  if (tag === "svg" || source.namespaceURI === "http://www.w3.org/2000/svg") {
    // SVG subtrees keep their attributes; only the root needs a size.
    if (tag === "svg") {
      const rect = source.getBoundingClientRect();
      target.setAttribute("width", String(Math.ceil(rect.width)));
      target.setAttribute("height", String(Math.ceil(rect.height)));
    }
    return;
  }
  if (boxOnly && root) {
    target.replaceChildren();
    return;
  }
  const sourceChildren = Array.from(source.children);
  const targetChildren = Array.from(target.children);
  for (let i = 0; i < sourceChildren.length; i++) {
    const s = sourceChildren[i];
    const t = targetChildren[i];
    if (s && t) await inlineTree(s, t, policy, budget, boxOnly, false);
  }
}

/** The CSS transform including the individual translate, rotate and scale properties. */
export function fullMatrix(css: CSSStyleDeclaration) {
  const matrix = new DOMMatrix();
  if (css.translate !== "none") {
    const [x = 0, y = 0] = css.translate.split(/\s+/).map(Number.parseFloat);
    matrix.translateSelf(x, y);
  }
  if (css.rotate !== "none") {
    const angle = css.rotate.split(/\s+/).at(-1) ?? "0";
    const value = Number.parseFloat(angle);
    const degrees = angle.endsWith("rad")
      ? (value * 180) / Math.PI
      : angle.endsWith("turn")
        ? value * 360
        : angle.endsWith("grad")
          ? value * 0.9
          : value;
    matrix.rotateSelf(degrees);
  }
  if (css.scale !== "none") {
    const [x = 1, y = x] = css.scale.split(/\s+/).map(Number.parseFloat);
    matrix.scaleSelf(x, y);
  }
  if (css.transform !== "none")
    matrix.multiplySelf(new DOMMatrix(css.transform));
  return matrix;
}

/** Renders `element` (or just its box) to a PNG blob at the element's size. */
/**
 * Renders a pseudo-element that has no native equivalent. A mounted stand-in
 * carries the pseudo-element's computed style (and its `content: url()` image),
 * is drawn, then removed. Returns the PNG and the box size in CSS pixels.
 */
export async function rasterizePseudo(
  host: Element,
  which: "::before" | "::after",
  mount: (element: HTMLElement) => HTMLElement,
  policy: Pick<ResourcePolicy, "signal" | "localFile">,
  imageUrl: string | undefined,
  omitFilter = false,
) {
  const css = getComputedStyle(host, which);
  const skip = new Set([
    "content",
    "position",
    "left",
    "top",
    "right",
    "bottom",
    "inset-block-start",
    "inset-block-end",
    "inset-inline-start",
    "inset-inline-end",
    "margin-top",
    "margin-right",
    "margin-bottom",
    "margin-left",
    "transform",
    "translate",
    "rotate",
    "scale",
    "animation-name",
    "transition-property",
    "counter-increment",
    "counter-reset",
    "counter-set",
    "display",
  ]);
  if (omitFilter) skip.add("filter");
  let text = "";
  for (let i = 0; i < css.length; i++) {
    const name = css.item(i);
    if (
      name &&
      !skip.has(name) &&
      !name.startsWith("margin-") &&
      !name.startsWith("inset-")
    )
      text += `${name}:${css.getPropertyValue(name)};`;
  }
  const display = /flex|grid/.test(css.display) ? css.display : "block";
  const temp = host.ownerDocument.createElement("div");
  temp.setAttribute(
    "style",
    `${text}display:${display};position:absolute;left:0;top:0;margin:0;${omitFilter ? "filter:none;" : ""}`,
  );
  if (imageUrl) {
    const image = host.ownerDocument.createElement("img");
    image.setAttribute("src", imageUrl);
    temp.append(image);
  }
  mount(temp);
  try {
    const width = Math.ceil(temp.offsetWidth);
    const height = Math.ceil(temp.offsetHeight);
    if (width < 1 || height < 1)
      throw new Error("The generated box has no size.");
    const blob = await rasterizeElement(temp, policy, { scale: 2 });
    return { blob, width: temp.offsetWidth, height: temp.offsetHeight };
  } finally {
    temp.remove();
  }
}

export async function rasterizeElement(
  element: Element,
  policy: Pick<ResourcePolicy, "signal" | "localFile">,
  options: RasterOptions = {},
): Promise<Blob> {
  const rect = element.getBoundingClientRect();
  const html = element as HTMLElement;
  const layoutWidth = Math.ceil(html.offsetWidth || rect.width);
  const layoutHeight = Math.ceil(html.offsetHeight || rect.height);
  let width = layoutWidth;
  let height = layoutHeight;
  let place: { left: number; top: number } | undefined;
  if (options.keepTransform) {
    // Transformed bounding box of the layout box, around its transform origin.
    const css = getComputedStyle(element);
    const matrix = fullMatrix(css);
    const [ox = 0, oy = 0] = css.transformOrigin
      .split(/\s+/)
      .map(Number.parseFloat);
    const points = [
      [0, 0],
      [layoutWidth, 0],
      [0, layoutHeight],
      [layoutWidth, layoutHeight],
    ].map(([x = 0, y = 0]) => {
      const mapped = matrix.transformPoint(new DOMPoint(x - ox, y - oy));
      return { x: mapped.x + ox, y: mapped.y + oy };
    });
    const minX = Math.min(...points.map((point) => point.x));
    const minY = Math.min(...points.map((point) => point.y));
    width = Math.ceil(Math.max(...points.map((point) => point.x)) - minX);
    height = Math.ceil(Math.max(...points.map((point) => point.y)) - minY);
    place = { left: -minX, top: -minY };
  }
  if (!width || !height || width * height > 16_000_000)
    throw new Error("Unsupported raster dimensions.");
  const clone = element.cloneNode(true) as Element;
  await inlineTree(
    element,
    clone,
    policy,
    { nodes: 0, max: options.maxNodes ?? 600 },
    options.boxOnly ?? false,
    true,
    options.keepBorder ?? false,
    place,
  );
  clone.setAttribute("xmlns", xhtml);
  (clone as HTMLElement).style.setProperty("width", `${layoutWidth}px`);
  (clone as HTMLElement).style.setProperty("height", `${layoutHeight}px`);
  (clone as HTMLElement).style.setProperty("box-sizing", "border-box");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject x="0" y="0" width="${width}" height="${height}">${new XMLSerializer().serializeToString(clone)}</foreignObject></svg>`;
  const scale = Math.min(options.scale ?? 1, 3);
  policy.signal.throwIfAborted();
  return svgToPng(svg, Math.ceil(width * scale), Math.ceil(height * scale));
}
