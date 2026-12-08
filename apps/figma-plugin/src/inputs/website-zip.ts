import { Unzip, UnzipInflate, UnzipPassThrough } from "fflate";
import type { AssetResolver, LocalAsset } from "../renderer/policy";
import { InputError, decodeHtml } from "./html-file";

export const zipLimits = {
  archiveBytes: 200 * 1024 * 1024,
  files: 3000,
  /** Total decompressed bytes across all entries. */
  totalBytes: 320 * 1024 * 1024,
  entryBytes: 48 * 1024 * 1024,
  pathLength: 400,
} as const;

/**
 * Normalizes an archive path. Returns `undefined` for anything that could
 * escape the project: absolute paths, drive letters, `..`, NUL bytes.
 */
export function safePath(raw: string): string | undefined {
  if (raw.includes("\0")) return undefined;
  const path = raw.replace(/\\/g, "/");
  if (path.startsWith("/") || /^[a-z]:/i.test(path)) return undefined;
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") return undefined;
    parts.push(part);
  }
  const joined = parts.join("/");
  return joined && joined.length <= zipLimits.pathLength ? joined : undefined;
}

export interface Project {
  files: Map<string, Uint8Array>;
  /** HTML entry points, root-most first. */
  pages: string[];
}

const ignored = (path: string) =>
  path.startsWith("__MACOSX/") ||
  path.split("/").some((part) => part === ".DS_Store" || part === "Thumbs.db");

/** Reads a website ZIP with bounded, streaming decompression. Never executes anything. */
export function readProjectZip(bytes: Uint8Array): Project {
  if (bytes.length > zipLimits.archiveBytes)
    throw new InputError("This ZIP file is too large.");
  if (bytes.length < 22 || bytes[0] !== 0x50 || bytes[1] !== 0x4b)
    throw new InputError("This is not a valid ZIP file.");
  if (!hasEndRecord(bytes))
    throw new InputError("This ZIP file is damaged or incomplete.");
  const files = new Map<string, Uint8Array>();
  let total = 0;
  let count = 0;
  // fflate reports callback exceptions as stream errors, so the first problem
  // is recorded here and rethrown once the stream stops.
  let failure: InputError | undefined;
  const fail = (error: InputError) => {
    failure ??= error;
  };
  const unzip = new Unzip();
  unzip.register(UnzipInflate);
  unzip.register(UnzipPassThrough);
  unzip.onfile = (entry) => {
    if (failure || entry.name.endsWith("/")) return;
    const path = safePath(entry.name);
    if (!path)
      return fail(
        new InputError(
          "This ZIP contains an unsafe file path.",
          entry.name.slice(0, 80),
        ),
      );
    if (ignored(path)) return;
    if (++count > zipLimits.files)
      return fail(new InputError("This ZIP contains too many files."));
    if (files.has(path))
      return fail(new InputError("This ZIP contains duplicate file names."));
    const chunks: Uint8Array[] = [];
    let size = 0;
    entry.ondata = (error, chunk, final) => {
      if (failure) return;
      if (error) return fail(new InputError("This ZIP file is damaged."));
      size += chunk.length;
      total += chunk.length;
      // Counting output as it is produced bounds memory even for decompression bombs.
      if (size > zipLimits.entryBytes || total > zipLimits.totalBytes) {
        chunks.length = 0;
        entry.terminate();
        return fail(
          new InputError(
            "This ZIP expands to more data than SnowyShot will import.",
          ),
        );
      }
      chunks.push(chunk);
      if (final) {
        const out = new Uint8Array(size);
        let at = 0;
        for (const part of chunks) {
          out.set(part, at);
          at += part.length;
        }
        files.set(path, out);
      }
    };
    entry.start();
  };
  try {
    unzip.push(bytes, true);
  } catch {
    failure ??= new InputError("This ZIP file could not be read.");
  }
  if (failure) throw failure;
  const pages = [...files.keys()]
    .filter((path) => /\.html?$/i.test(path))
    .sort(
      (a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b),
    );
  if (!pages.length) throw new InputError("This ZIP contains no HTML files.");
  return { files, pages };
}

/** A ZIP ends with an end-of-central-directory record; without one it was cut short. */
function hasEndRecord(bytes: Uint8Array) {
  const stop = Math.max(0, bytes.length - 22 - 0xffff);
  for (let i = bytes.length - 22; i >= stop; i--) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 5 &&
      bytes[i + 3] === 6
    )
      return true;
  }
  return false;
}

const dirname = (path: string) =>
  path.slice(0, Math.max(0, path.lastIndexOf("/")));

/** Resolves `url` against the directory of `from` inside the project root. */
export function resolveProjectPath(
  url: string,
  from: string,
): string | undefined {
  const clean = url.trim().split(/[?#]/)[0] ?? "";
  if (!clean) return undefined;
  let decoded = clean;
  try {
    decoded = decodeURIComponent(clean);
  } catch {
    /* Keep the raw path. */
  }
  decoded = decoded.replace(/\\/g, "/");
  if (decoded.includes("\0") || /^[a-z]:/i.test(decoded)) return undefined;
  // `..` may climb out of the page directory, never out of the project root.
  const parts = decoded.startsWith("/")
    ? []
    : dirname(from).split("/").filter(Boolean);
  for (const part of decoded.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (!parts.pop()) return undefined;
    } else parts.push(part);
  }
  return safePath(parts.join("/"));
}

const mimeByExtension: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  svg: "image/svg+xml",
  bmp: "image/bmp",
  ico: "image/x-icon",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
};

export function createProjectResolver(project: Project): AssetResolver {
  const lower = new Map<string, string>();
  for (const key of project.files.keys()) lower.set(key.toLowerCase(), key);
  const find = (url: string, from: string) => {
    const path = resolveProjectPath(url, from);
    if (!path) return undefined;
    const key = project.files.has(path) ? path : lower.get(path.toLowerCase());
    const bytes = key ? project.files.get(key) : undefined;
    return key && bytes ? { path: key, bytes } : undefined;
  };
  return {
    asset(url, from): LocalAsset | undefined {
      const hit = find(url, from);
      if (!hit) return undefined;
      const ext = hit.path.split(".").pop()?.toLowerCase() ?? "";
      return {
        mime: mimeByExtension[ext] ?? "application/octet-stream",
        bytes: hit.bytes,
      };
    },
    stylesheet(url, from) {
      const hit = find(url, from);
      if (!hit || !/\.css$/i.test(hit.path)) return undefined;
      return { text: decodeHtml(hit.bytes), path: hit.path };
    },
  };
}
