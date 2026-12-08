import { cssUrls, readBounded } from "@snowyshot/engine/resources";
import { fromBase64, toBase64 } from "@snowyshot/engine/bytes";
import { maxAssetBytes } from "@snowyshot/engine/scene";
import { withDebugger } from "./debugger";

const mimeByExtension: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  svg: "image/svg+xml",
  ico: "image/x-icon",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
  css: "text/css",
  mp3: "audio/mpeg",
  mp4: "video/mp4",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  ogv: "video/ogg",
  wav: "audio/wav",
  webm: "video/webm",
};

export function localResource(page: string, source: string) {
  const base = new URL(page);
  const file = new URL(source);
  const directory = new URL(".", base);
  const path = decodeURIComponent(file.pathname);
  const lower = path.toLowerCase();
  const extension = lower.split(".").pop() ?? "";
  const mime = mimeByExtension[extension];
  if (
    base.protocol !== "file:" ||
    file.protocol !== "file:" ||
    !path.startsWith(decodeURIComponent(directory.pathname)) ||
    file.host ||
    /[\\\x00-\x1f]/u.test(path) ||
    path.split("/").some((segment) => segment === ".." || segment === ".") ||
    !Object.hasOwn(mimeByExtension, extension) ||
    !mime
  ) {
    throw new Error(
      "Local resources must be supported assets in the page's directory.",
    );
  }
  file.hash = "";
  return { file, mime };
}

type ResourceTree = {
  frame: { id: string; url: string };
  resources: { url: string; contentSize?: number }[];
  childFrames?: ResourceTree[];
};

export async function readLocalFile(
  tabId: number,
  page: string,
  source: string,
) {
  if (!(await chrome.extension.isAllowedFileSchemeAccess()))
    throw new Error(
      "Enable Allow access to file URLs in the extension details.",
    );
  const { file, mime } = localResource(page, source);
  return withDebugger(tabId, async (call) => {
    await call("Page.enable");
    const { frameTree } = await call<{ frameTree: ResourceTree }>(
      "Page.getResourceTree",
    );
    if (new URL(frameTree.frame.url).pathname !== new URL(page).pathname) {
      throw new Error("The local page changed during capture.");
    }
    const frames = [frameTree];
    let frameId: string | undefined;
    for (const tree of frames) {
      const match = tree.resources.find(
        (resource) => resource.url === file.href,
      );
      if (match && (match.contentSize ?? 0) <= maxAssetBytes) {
        frameId = tree.frame.id;
        break;
      }
      if (tree.childFrames)
        frames.push(
          ...tree.childFrames.filter((child) =>
            child.frame.url.startsWith("file:"),
          ),
        );
    }
    async function read(url: string, frameId: string) {
      return call<{ content: string; base64Encoded: boolean }>(
        "Page.getResourceContent",
        { frameId, url },
      );
    }
    const loaded = frameId
      ? await read(file.href, frameId).catch(() => undefined)
      : undefined;
    if (!loaded && mime.startsWith("font/")) {
      // Chromium can block a file @font-face from the page context and omit it
      // from the resource tree. Require provenance in a stylesheet the tab loaded.
      const styles = frames
        .flatMap((tree) =>
          tree.resources.flatMap((resource) => {
            try {
              return localResource(page, resource.url).mime === "text/css" &&
                (resource.contentSize ?? 0) <= 512 * 1024
                ? [{ tree, url: resource.url }]
                : [];
            } catch {
              return [];
            }
          }),
        )
        .slice(0, 24);
      for (const { tree, url } of styles) {
        const sheet = await read(url, tree.frame.id).catch(() => undefined);
        if (
          !sheet ||
          sheet.base64Encoded ||
          sheet.content.length > 512 * 1024 ||
          !cssUrls(sheet.content, url).includes(file.href)
        )
          continue;
        const permitted = await readBounded(
          await fetch(file, {
            credentials: "omit",
            redirect: "error",
            signal: AbortSignal.timeout(4500),
          }),
        );
        return {
          bytes: toBase64(new Uint8Array(await permitted.arrayBuffer())),
          mime,
        };
      }
    }
    if (!loaded)
      throw new Error(
        "This local asset is unavailable in Chromium's loaded resources.",
      );
    const { content, base64Encoded } = loaded;
    if (content.length > 4 * Math.ceil(maxAssetBytes / 3))
      throw new Error("Local asset exceeds the size limit.");
    const data = base64Encoded
      ? fromBase64(content)
      : new TextEncoder().encode(content);
    if (data.length > maxAssetBytes)
      throw new Error("Local asset exceeds the size limit.");
    return { bytes: toBase64(data), mime };
  });
}
