/**
 * Resource policy for untrusted HTML. The renderer never lets uploaded
 * content request anything: every URL is either a fragment, a validated
 * `data:` URI, or a local asset that SnowyShot inlines itself. Everything
 * else is blocked and reported.
 */

export const limits = {
  /** Maximum size of a single HTML document in bytes. */
  htmlBytes: 25 * 1024 * 1024,
  /** Maximum size of one inlined asset in bytes. */
  assetBytes: 8 * 1024 * 1024,
  /** Maximum combined size of the generated render document in characters. */
  documentChars: 96 * 1024 * 1024,
  /** Maximum nested `@import` depth. */
  importDepth: 5,
  /** Maximum number of stylesheets loaded through `@import` or `<link>`. */
  stylesheets: 64,
  /** Maximum DOM elements in the sanitized document. */
  elements: 12_000,
  /** Render stabilization budget. */
  settleMs: 8000,
} as const;

export type Warn = (message: string) => void;

export interface LocalAsset {
  mime: string;
  bytes: Uint8Array;
}

/** Resolves a path relative to another document inside an uploaded project. */
export interface AssetResolver {
  /** Returns the asset at `url` (relative to `from`), or `undefined`. */
  asset(url: string, from: string): LocalAsset | undefined;
  /** Returns the text of a stylesheet at `url` and its normalized path. */
  stylesheet(
    url: string,
    from: string,
  ): { text: string; path: string } | undefined;
}

export const emptyResolver: AssetResolver = {
  asset: () => undefined,
  stylesheet: () => undefined,
};

export type UrlKind = "fragment" | "data" | "relative" | "external";

const strip = (value: string) =>
  // Browsers ignore ASCII tab and newline inside URLs and trim C0 controls.
  value.replace(/[\u0000- ]+/g, (m) => (m.length ? "" : m)).trim();

export function classifyUrl(raw: string): UrlKind {
  const value = strip(raw);
  if (value.startsWith("#")) return "fragment";
  if (/^data:/i.test(value)) return "data";
  if (/^[a-z][a-z0-9+.-]*:/i.test(value) || value.startsWith("//"))
    return "external";
  return "relative";
}

const imageMime =
  /^image\/(png|jpe?g|gif|webp|avif|bmp|svg\+xml|x-icon|vnd\.microsoft\.icon)$/i;
const fontMime =
  /^(font\/(woff2?|ttf|otf|sfnt)|application\/(font-woff2?|x-font-(woff2?|ttf|otf|truetype|opentype)|vnd\.ms-fontobject|octet-stream|x-font))$/i;

export type AssetKind = "image" | "font";

export function mimeAllowed(mime: string, kind: AssetKind) {
  return (kind === "font" ? fontMime : imageMime).test(mime.trim());
}

const dataUri = /^data:([^,;]*)((?:;[^,;]*)*),/i;

/**
 * Validates a `data:` URI. Returns the normalized URI, or `undefined` when its
 * type is not an allowed image/font type or it is too large.
 */
export function checkedDataUri(raw: string, kind: AssetKind) {
  const value = strip(raw);
  const match = dataUri.exec(value);
  if (!match) return undefined;
  const mime = (match[1] || "text/plain").toLowerCase();
  if (!mimeAllowed(mime, kind)) return undefined;
  if (value.length > (limits.assetBytes * 4) / 3 + 1024) return undefined;
  return value;
}

/**
 * Identifies a file from its first bytes. Returns `fallback` when no known
 * signature matches, so callers can refuse content that is not what it claims.
 */
export function sniffMime(bytes: Uint8Array, fallback: string) {
  const at = (i: number) => bytes[i] ?? 0;
  if (at(0) === 0x89 && at(1) === 0x50 && at(2) === 0x4e && at(3) === 0x47)
    return "image/png";
  if (at(0) === 0xff && at(1) === 0xd8) return "image/jpeg";
  if (at(0) === 0x47 && at(1) === 0x49 && at(2) === 0x46) return "image/gif";
  if (
    at(0) === 0x52 &&
    at(1) === 0x49 &&
    at(2) === 0x46 &&
    at(3) === 0x46 &&
    at(8) === 0x57 &&
    at(9) === 0x45
  )
    return "image/webp";
  if (at(4) === 0x66 && at(5) === 0x74 && at(6) === 0x79 && at(7) === 0x70)
    return "image/avif";
  if (at(0) === 0x42 && at(1) === 0x4d) return "image/bmp";
  if (at(0) === 0 && at(1) === 0 && at(2) === 1 && at(3) === 0)
    return "image/x-icon";
  const magic = (at(0) << 24) | (at(1) << 16) | (at(2) << 8) | at(3);
  if (magic === 0x00010000 || magic === 0x4f54544f) return "font/ttf";
  if (magic === 0x774f4646) return "font/woff";
  if (magic === 0x774f4632) return "font/woff2";
  return fallback;
}

function toBase64(bytes: Uint8Array) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 8192)
    out += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(out);
}

const uriCache = new WeakMap<Uint8Array, Map<string, string>>();

/** Encodes a local asset as a `data:` URI, after verifying its content type. */
export function assetDataUri(asset: LocalAsset, kind: AssetKind) {
  if (asset.bytes.length > limits.assetBytes || !asset.bytes.length)
    return undefined;
  // The bytes decide the type. A declared type is never trusted on its own,
  // so HTML or script renamed to .png is refused instead of being re-labeled.
  const sniffed = sniffMime(asset.bytes, "");
  const mime =
    kind === "image" && looksLikeSvg(asset.bytes) ? "image/svg+xml" : sniffed;
  if (!mime || !mimeAllowed(mime, kind)) return undefined;
  let byMime = uriCache.get(asset.bytes);
  if (!byMime) uriCache.set(asset.bytes, (byMime = new Map()));
  let uri = byMime.get(mime);
  if (!uri) {
    uri = `data:${mime};base64,${toBase64(asset.bytes)}`;
    byMime.set(mime, uri);
  }
  return uri;
}

function looksLikeSvg(bytes: Uint8Array) {
  const head = new TextDecoder().decode(bytes.subarray(0, 512)).trimStart();
  return /^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!doctype svg[^>]*>\s*)?<svg[\s>]/i.test(
    head,
  );
}
