import { canvasBlob, cssUrls, discoverFonts } from "@snowyshot/engine";
import { pageResource, safeName } from "./actions";

export type Asset = {
  id: string;
  kind: "Image" | "SVG" | "Font" | "Video" | "Audio";
  source: string;
  width?: number;
  height?: number;
  element?: Element;
  blob?: Blob;
};

const svgNodes = new Set(
  "svg defs g path circle ellipse rect line polyline polygon title desc clipPath mask linearGradient radialGradient stop text tspan".split(
    " ",
  ),
);
function exportSvg(element: SVGSVGElement) {
  const clone = element.cloneNode(true) as SVGSVGElement;
  for (const node of [clone, ...clone.querySelectorAll("*")]) {
    if (
      !svgNodes.has(node.localName) ||
      node.namespaceURI !== "http://www.w3.org/2000/svg"
    ) {
      node.remove();
      continue;
    }
    for (const attribute of [...node.attributes]) {
      if (
        /^(?:on|xmlns)/i.test(attribute.name) ||
        /^(?:style|href|src)$/i.test(attribute.localName) ||
        (/url\(/i.test(attribute.value) &&
          !/^url\(#[\w-]+\)$/.test(attribute.value))
      ) {
        node.removeAttributeNode(attribute);
      }
    }
  }
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  return new Blob([new XMLSerializer().serializeToString(clone)], {
    type: "image/svg+xml",
  });
}

export async function discoverAssets(signal: AbortSignal, media: boolean) {
  const items = new Map<string, Asset>();
  function add(item: Omit<Asset, "id">) {
    const id = item.source === "Inline SVG" ? `svg:${items.size}` : item.source;
    if (!items.has(id) && items.size < 600) items.set(id, { ...item, id });
  }
  const walker = document.createTreeWalker(
    document.documentElement,
    NodeFilter.SHOW_ELEMENT,
    {
      acceptNode(node) {
        return (node as Element).matches(
          "[data-snowyshot-host],script,noscript,template",
        )
          ? NodeFilter.FILTER_REJECT
          : NodeFilter.FILTER_ACCEPT;
      },
    },
  );
  let visited = 0;
  for (
    let node = walker.nextNode();
    node && visited < 7000;
    node = walker.nextNode(), visited++
  ) {
    signal.throwIfAborted();
    if (visited && visited % 160 === 0)
      await new Promise((resolve) => setTimeout(resolve, 0));
    const element = node as Element;
    if (media) {
      if (!(element instanceof HTMLMediaElement)) continue;
      const kind = element instanceof HTMLVideoElement ? "Video" : "Audio";
      for (const source of new Set(
        [
          element.currentSrc,
          element.src,
          ...[...element.querySelectorAll("source")].map((child) => child.src),
        ].filter(Boolean),
      )) {
        add({
          kind,
          source,
          element,
          ...(element instanceof HTMLVideoElement && {
            width: element.videoWidth,
            height: element.videoHeight,
          }),
        });
      }
      if (!element.currentSrc && !element.src)
        add({ kind, source: "Track without a direct URL", element });
      continue;
    }
    if (
      element instanceof HTMLImageElement &&
      (element.currentSrc || element.getAttribute("src"))
    ) {
      const source = element.currentSrc || element.src;
      add({
        kind: /\.svg(?:$|[?#])|^data:image\/svg/i.test(source)
          ? "SVG"
          : "Image",
        source,
        element,
        width: element.naturalWidth,
        height: element.naturalHeight,
      });
    }
    if (
      element instanceof SVGSVGElement &&
      !element.parentElement?.closest("svg")
    ) {
      const { width, height } = element.getBoundingClientRect();
      add({ kind: "SVG", source: "Inline SVG", element, width, height });
    }
    if (
      element instanceof HTMLLinkElement &&
      /(^|\s)icon($|\s)/.test(element.rel) &&
      element.href
    ) {
      add({ kind: "Image", source: element.href });
    }
    const css = getComputedStyle(element);
    for (const source of cssUrls(css.backgroundImage, element.baseURI))
      add({ kind: "Image", source });
  }
  if (!media) {
    for (const face of discoverFonts(document))
      for (const source of face.urls) add({ kind: "Font", source });
  }
  return [...items.values()];
}

export async function assetBlob(asset: Asset, signal: AbortSignal) {
  signal.throwIfAborted();
  if (asset.blob) return asset.blob;
  if (asset.element instanceof SVGSVGElement) return exportSvg(asset.element);
  let blob: Blob;
  try {
    blob = await pageResource(asset.source, signal);
  } catch (error) {
    signal.throwIfAborted();
    if (!(asset.element instanceof HTMLImageElement)) throw error;
    blob = await canvasBlob(
      asset.element,
      asset.element.naturalWidth,
      asset.element.naturalHeight,
    );
  }
  signal.throwIfAborted();
  if (blob.type === "image/svg+xml") {
    const parsed = new DOMParser().parseFromString(
      await blob.text(),
      "image/svg+xml",
    );
    const root = parsed.documentElement;
    if (
      root.localName !== "svg" ||
      root.namespaceURI !== "http://www.w3.org/2000/svg"
    )
      throw new Error("Invalid SVG.");
    return exportSvg(root as unknown as SVGSVGElement);
  }
  if (asset.kind === "Image" && !blob.type.startsWith("image/"))
    throw new Error("The source did not contain an image.");
  return blob;
}

export function assetFileName(asset: Asset, blob: Blob, index = 0) {
  if (asset.source === "Inline SVG") return `vector-${index + 1}.svg`;
  const url = new URL(asset.source);
  const format = blob.type.split("/")[1]?.replace("+xml", "") || "bin";
  if (["data:", "blob:"].includes(url.protocol))
    return `${asset.kind.toLowerCase()}-${index + 1}.${format}`;
  return safeName(
    url.pathname.split("/").pop() ?? "",
    `asset-${index + 1}.${format}`,
  );
}
