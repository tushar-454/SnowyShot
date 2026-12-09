/**
 * Builds a static, script-free copy of the live page for the responsive
 * device frame. The copy is rendered in a sandboxed `srcdoc` iframe, so nothing
 * is navigated, no page script runs again, and file pages stay readable.
 */

export type Snapshot = { html: string; notes: string[] };

const maxHtml = 24_000_000;
const maxCanvasData = 4_000_000;

function paired(live: Element, copy: Element) {
  const pairs: [Element, Element][] = [];
  const a = document.createTreeWalker(live, NodeFilter.SHOW_ELEMENT);
  const b = document.createTreeWalker(copy, NodeFilter.SHOW_ELEMENT);
  for (
    let x: Node | null = a.currentNode, y: Node | null = b.currentNode;
    x && y;
    x = a.nextNode(), y = b.nextNode()
  )
    pairs.push([x as Element, y as Element]);
  return pairs;
}

export function pageSnapshot(source: Document, signal: AbortSignal): Snapshot {
  const notes: string[] = [];
  const root = source.documentElement.cloneNode(true) as HTMLElement;
  const remove: Element[] = [];
  let shadows = 0;
  let canvases = 0;
  const pairs = paired(source.documentElement, root);
  for (const [live, copy] of pairs) {
    signal.throwIfAborted();
    const name = live.localName;
    if (live.hasAttribute("data-snowyshot-host")) {
      remove.push(copy);
      continue;
    }
    if (live.shadowRoot) shadows++;
    if (
      name === "script" ||
      name === "noscript" ||
      name === "template" ||
      (name === "link" &&
        /preload|modulepreload|prefetch|dns-prefetch|preconnect/i.test(
          live.getAttribute("rel") ?? "",
        )) ||
      (name === "meta" &&
        live.getAttribute("http-equiv")?.toLowerCase() === "refresh") ||
      name === "base"
    ) {
      remove.push(copy);
    } else if (name === "style" && live instanceof HTMLStyleElement) {
      try {
        const rules = live.sheet?.cssRules;
        if (rules) {
          const text = Array.from(rules, (rule) => rule.cssText).join("\n");
          if (text && text !== live.textContent) copy.textContent = text;
        }
        if (live.nonce) copy.setAttribute("nonce", live.nonce);
      } catch {
        // A style sheet from another origin keeps its original text.
      }
    } else if (name === "iframe" || name === "frame" || name === "object") {
      const { width, height } = live.getBoundingClientRect();
      const placeholder = source.createElement("div");
      placeholder.setAttribute("role", "img");
      placeholder.setAttribute("aria-label", "Embedded content");
      placeholder.style.cssText = `width:${Math.round(width)}px;height:${Math.round(height)}px;background:repeating-linear-gradient(45deg,#e4e4e7,#e4e4e7 8px,#f4f4f5 8px,#f4f4f5 16px);display:inline-block`;
      copy.replaceWith(placeholder);
      notes.push("Embedded frames are shown as placeholders.");
    } else if (name === "canvas" && live instanceof HTMLCanvasElement) {
      try {
        const data = live.toDataURL("image/png");
        if (data.length <= maxCanvasData) {
          const image = source.createElement("img");
          image.src = data;
          image.className = copy.className;
          image.setAttribute("style", copy.getAttribute("style") ?? "");
          image.width = live.width;
          image.height = live.height;
          copy.replaceWith(image);
          canvases++;
        }
      } catch {
        // A tainted canvas cannot be read.
      }
    } else if (live instanceof HTMLInputElement) {
      if (live.type !== "password" && live.type !== "file")
        copy.setAttribute("value", live.value);
      if (live.checked) copy.setAttribute("checked", "");
      else copy.removeAttribute("checked");
    } else if (live instanceof HTMLTextAreaElement) {
      copy.textContent = live.value;
    } else if (live instanceof HTMLMediaElement) {
      copy.removeAttribute("autoplay");
      copy.setAttribute("preload", "none");
    }
  }
  for (const element of remove) element.remove();
  const head =
    root.querySelector("head") ??
    root.insertBefore(source.createElement("head"), root.firstChild);
  const base = source.createElement("base");
  base.href = source.baseURI;
  head.prepend(base);
  const charset = source.createElement("meta");
  charset.setAttribute("charset", "utf-8");
  head.prepend(charset);
  try {
    const rules = source.adoptedStyleSheets.flatMap((sheet) =>
      Array.from(sheet.cssRules, (rule) => rule.cssText),
    );
    if (rules.length) {
      const style = source.createElement("style");
      style.textContent = rules.join("\n");
      head.append(style);
    }
  } catch {
    notes.push("Some constructed styles could not be copied.");
  }
  if (shadows)
    notes.push("Shadow DOM content is not included in the frame preview.");
  if (canvases) notes.push("Canvases are shown as still images.");
  const html = `<!doctype html>${root.outerHTML}`;
  if (html.length > maxHtml)
    throw new Error("This page is too large for the device frame.");
  return { html, notes: [...new Set(notes)] };
}
