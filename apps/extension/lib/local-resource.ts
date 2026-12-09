export const fileAccessHelp = import.meta.env.FIREFOX
  ? "Enable Access local files on your computer under SnowyShot’s Permissions and data, then reload the page."
  : "Enable Allow access to file URLs in the extension details, then retry.";

export const mimeByExtension: Record<string, string> = {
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
  return {
    file,
    mime,
    relativePath: path.slice(decodeURIComponent(directory.pathname).length),
  };
}
