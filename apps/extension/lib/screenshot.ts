import { fromBase64 } from "@snowyshot/engine/bytes";
import { send, type Rect } from "./messages";
import type { Settings } from "./settings";

const nextFrame = () =>
  new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  );

export function region(
  a: { x: number; y: number },
  b: { x: number; y: number },
): Rect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y),
  };
}

const maxPixels = 28_000_000;
const frameDelay = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const stop = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", stop);
      resolve();
    }, ms);
    signal.addEventListener("abort", stop, { once: true });
  });

async function captureBitmap(data: string) {
  const buffer = fromBase64(data.slice(data.indexOf(",") + 1));
  return createImageBitmap(new Blob([buffer], { type: "image/png" }));
}

async function stitch(
  rect: Rect | undefined,
  highResolution: boolean,
  signal: AbortSignal,
) {
  const root = document.scrollingElement;
  if (!(root instanceof HTMLElement))
    throw new Error("Page scrolling is unavailable.");
  const original = { x: scrollX, y: scrollY };
  const viewport = { width: root.clientWidth, height: root.clientHeight };
  const style = root.style;
  const originals = ["scroll-behavior", "scroll-snap-type"].map((name) => ({
    name,
    value: style.getPropertyValue(name),
    priority: style.getPropertyPriority(name),
  }));
  const area = rect ?? {
    x: 0,
    y: 0,
    width: root.scrollWidth,
    height: root.scrollHeight,
  };
  const columns = Math.ceil(area.width / viewport.width);
  const rows = Math.ceil(area.height / viewport.height);
  if (!columns || !rows || columns * rows > 32)
    throw new Error(
      "This page is too large for scroll capture. Close DevTools and retry.",
    );
  const dpr = highResolution ? devicePixelRatio : 1;
  const scale = Math.min(
    dpr,
    15_000 / Math.max(area.width, area.height),
    Math.sqrt(maxPixels / (area.width * area.height)),
  );
  const surface = new OffscreenCanvas(
    Math.max(1, Math.round(area.width * scale)),
    Math.max(1, Math.round(area.height * scale)),
  );
  const ctx = surface.getContext("2d");
  if (!ctx) throw new Error("Screenshot canvas is unavailable.");
  try {
    style.setProperty("scroll-behavior", "auto", "important");
    style.setProperty("scroll-snap-type", "none", "important");
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        signal.throwIfAborted();
        const x = area.x + column * viewport.width;
        const y = area.y + row * viewport.height;
        const width = Math.min(viewport.width, area.x + area.width - x);
        const height = Math.min(viewport.height, area.y + area.height - y);
        window.scrollTo({ left: x, top: y, behavior: "instant" });
        await nextFrame();
        if (row || column) await frameDelay(535, signal);
        const captured = await captureBitmap(
          await send({
            kind: "screen.capture",
            mode: "viewport",
            highResolution,
          }),
        );
        try {
          const pixelRatio = captured.width / innerWidth;
          ctx.drawImage(
            captured,
            (x - scrollX) * pixelRatio,
            (y - scrollY) * pixelRatio,
            width * pixelRatio,
            height * pixelRatio,
            (x - area.x) * scale,
            (y - area.y) * scale,
            width * scale,
            height * scale,
          );
        } finally {
          captured.close();
        }
      }
    }
    return surface.convertToBlob();
  } finally {
    window.scrollTo({ left: original.x, top: original.y, behavior: "instant" });
    for (const { name, value, priority } of originals) {
      if (value) style.setProperty(name, value, priority);
      else style.removeProperty(name);
    }
  }
}

export async function screenshot(
  host: HTMLElement,
  mode: "viewport" | "full" | "crop",
  rect: Rect | undefined,
  settings: Settings,
  signal: AbortSignal,
) {
  const viewport = {
    x: scrollX,
    y: scrollY,
    width: innerWidth,
    height: innerHeight,
  };
  const visible = host.style.getPropertyValue("visibility");
  const priority = host.style.getPropertyPriority("visibility");
  const masks: { element: HTMLElement; value: string; priority: string }[] = [];
  host.style.setProperty("visibility", "hidden", "important");
  try {
    const scopes: (Document | ShadowRoot)[] = [document];
    for (const scope of scopes) {
      const selector =
        "input,textarea,select,[contenteditable]:not([contenteditable=false])";
      for (const element of scope.querySelectorAll<HTMLElement>(selector)) {
        if (masks.length >= 5000)
          throw new Error("Too many form fields to mask safely.");
        masks.push({
          element,
          value: element.style.getPropertyValue("visibility"),
          priority: element.style.getPropertyPriority("visibility"),
        });
        element.style.setProperty("visibility", "hidden", "important");
      }
      const walker = document.createTreeWalker(scope, NodeFilter.SHOW_ELEMENT);
      for (
        let node = walker.nextNode();
        node && scopes.length < 160;
        node = walker.nextNode()
      ) {
        const element = node as Element;
        if (element === host) continue;
        if (element.shadowRoot) scopes.push(element.shadowRoot);
        if (element.localName === "iframe") {
          const frame = (element as HTMLIFrameElement).contentDocument;
          if (frame) scopes.push(frame);
        }
      }
    }
    await nextFrame();
    signal.throwIfAborted();
    let raw: Blob;
    try {
      const data = await send({
        kind: "screen.capture",
        mode,
        rect: mode === "viewport" ? viewport : rect,
        highResolution: settings.highResolution,
      });
      raw = new Blob([fromBase64(data.slice(data.indexOf(",") + 1))], {
        type: "image/png",
      });
    } catch (error) {
      signal.throwIfAborted();
      if (
        mode === "viewport" ||
        !(error instanceof Error) ||
        !error.message.includes("could not attach the debugger")
      )
        throw error;
      raw = await stitch(rect, settings.highResolution, signal);
    }
    signal.throwIfAborted();
    const bitmap = await createImageBitmap(raw);
    try {
      const viewportScale =
        mode === "viewport" && !settings.highResolution
          ? Math.min(1, innerWidth / bitmap.width)
          : 1;
      const width = Math.max(1, Math.round(bitmap.width * viewportScale));
      const height = Math.max(1, Math.round(bitmap.height * viewportScale));
      if (width * height > 38_000_000)
        throw new Error("Screenshot dimensions exceed the memory budget.");
      if (viewportScale === 1 && settings.format === "png")
        return { blob: raw, width, height, png: raw };
      const canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Screenshot canvas is unavailable.");
      ctx.drawImage(bitmap, 0, 0, width, height);
      const blob = await canvas.convertToBlob({
        type: `image/${settings.format}`,
        quality: settings.quality / 100,
      });
      const png =
        settings.format === "png" ? blob : await canvas.convertToBlob();
      return { blob, width, height, png };
    } finally {
      bitmap.close();
    }
  } finally {
    if (visible) host.style.setProperty("visibility", visible, priority);
    else host.style.removeProperty("visibility");
    for (const { element, value, priority } of masks) {
      if (value) element.style.setProperty("visibility", value, priority);
      else element.style.removeProperty("visibility");
    }
  }
}
