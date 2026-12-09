/**
 * Resolves a Figit trace `domPath` (`:scope > div:nth-child(2) > p:nth-child(1)`,
 * optionally suffixed `::text[i]`) to its source element by walking child
 * indices. This avoids `querySelector` on deep documents, which re-evaluates the
 * selector from the root for every entry.
 */
export function resolveDomPath(
  root: Element,
  path: string,
): { element: Element; textIndex?: number } | undefined {
  let textIndex: number | undefined;
  let clean = path;
  const suffix = /::text\[(\d+)\]$/.exec(path);
  if (suffix) {
    textIndex = Number(suffix[1]);
    clean = path.slice(0, suffix.index);
  }
  if (!clean.startsWith(":scope")) return undefined;
  let element = root;
  if (clean.length > ":scope".length) {
    const parts = clean.slice(":scope > ".length).split(" > ");
    for (const part of parts) {
      const match = /:nth-child\((\d+)\)$/.exec(part);
      const child = match ? element.children[Number(match[1]) - 1] : undefined;
      if (!child) return undefined;
      element = child;
    }
  }
  return textIndex === undefined ? { element } : { element, textIndex };
}
