import { limits } from "../renderer/policy";

export class InputError extends Error {
  constructor(
    message: string,
    readonly hint?: string,
  ) {
    super(message);
    this.name = "InputError";
  }
}

export type SourceKind = "html" | "zip" | "snowyshot";

export function sourceKindOf(name: string): SourceKind | undefined {
  const lower = name.toLowerCase();
  if (/\.(html?|xhtml)$/.test(lower)) return "html";
  if (lower.endsWith(".zip")) return "zip";
  if (lower.endsWith(".snowyshot")) return "snowyshot";
  return undefined;
}

/** Decodes HTML bytes using a BOM or a `<meta charset>` declaration. */
export function decodeHtml(bytes: Uint8Array): string {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf)
    return new TextDecoder("utf-8").decode(bytes.subarray(3));
  if (bytes[0] === 0xff && bytes[1] === 0xfe)
    return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff)
    return new TextDecoder("utf-16be").decode(bytes);
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 2048));
  const declared = /<meta[^>]+charset\s*=\s*["']?\s*([\w-]+)/i.exec(head)?.[1];
  if (declared && !/^utf-?8$/i.test(declared)) {
    try {
      return new TextDecoder(declared).decode(bytes);
    } catch {
      /* Unknown label: fall through to UTF-8. */
    }
  }
  return new TextDecoder("utf-8").decode(bytes);
}

export interface HtmlSource {
  name: string;
  html: string;
}

/** Validates and reads a local HTML file. Nothing is uploaded anywhere. */
export async function readHtmlFile(file: File): Promise<HtmlSource> {
  if (sourceKindOf(file.name) !== "html")
    throw new InputError(
      "This is not an HTML file.",
      "Choose a .html or .htm file.",
    );
  if (file.size === 0) throw new InputError("This file is empty.");
  if (file.size > limits.htmlBytes)
    throw new InputError(
      "This HTML file is too large.",
      `Files up to ${Math.round(limits.htmlBytes / 1024 / 1024)} MB are supported. Move large images into a ZIP.`,
    );
  const html = decodeHtml(new Uint8Array(await file.arrayBuffer()));
  if (!/<[a-z!][^>]*>/i.test(html))
    throw new InputError("No HTML markup was found in this file.");
  return { name: file.name, html };
}
