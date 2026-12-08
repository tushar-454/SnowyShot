// Realm-independent element checks. Elements read from an iframe belong to
// another JavaScript realm, so `instanceof HTMLImageElement` is always false
// for them. Namespace and local name are stable across realms.
const html = "http://www.w3.org/1999/xhtml";
const svg = "http://www.w3.org/2000/svg";

export const isImage = (element: Element): element is HTMLImageElement =>
  element.namespaceURI === html && element.localName === "img";

export const isCanvas = (element: Element): element is HTMLCanvasElement =>
  element.namespaceURI === html && element.localName === "canvas";

export const isVideo = (element: Element): element is HTMLVideoElement =>
  element.namespaceURI === html && element.localName === "video";

export const isSvgRoot = (element: Element): element is SVGSVGElement =>
  element.namespaceURI === svg && element.localName === "svg";
