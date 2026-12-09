import { fromBase64 } from "@snowyshot/engine/bytes";
import {
  clipboardHtml,
  type Capture,
  readPageResource,
} from "@snowyshot/engine";
import { send } from "./messages";
import { readFirefoxLocalFile } from "./local-folder";

export const describe = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 15_000);
}

export function safeName(input: string, fallback = "snowyshot") {
  return (
    input
      .trim()
      .replace(/[\x00-\x1f<>:"/\\|?*]/g, "-")
      .replace(/^[. ]+|[. ]+$/g, "")
      .slice(0, 100) || fallback
  );
}

function copyWithEvent(mime: string, data: string) {
  let handled = false;
  const handler = (event: ClipboardEvent) => {
    if (!event.clipboardData) return;
    event.clipboardData.clearData();
    event.clipboardData.setData(mime, data);
    event.stopImmediatePropagation();
    event.preventDefault();
    handled = true;
  };
  window.addEventListener("copy", handler, { capture: true, once: true });
  try {
    if (!document.execCommand("copy") || !handled)
      throw new Error("Clipboard unavailable. Focus this tab and retry.");
  } finally {
    window.removeEventListener("copy", handler, true);
  }
}

export async function copyText(text: string) {
  try {
    if (!navigator.clipboard)
      throw new Error("Clipboard requires a secure context.");
    await navigator.clipboard.writeText(text);
  } catch {
    copyWithEvent("text/plain", text);
  }
}

export async function copyImage(png: Blob) {
  if (!navigator.clipboard || typeof ClipboardItem === "undefined")
    throw new Error(
      "Image clipboard needs a secure page. Save the image instead.",
    );
  await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
}

export async function copyCapture(capture: Capture) {
  const html = clipboardHtml(capture.bytes);
  try {
    if (!navigator.clipboard || typeof ClipboardItem === "undefined")
      throw new Error("Clipboard requires a secure context.");
    await navigator.clipboard.write([
      new ClipboardItem({
        "text/html": new Blob([html], { type: "text/html" }),
      }),
    ]);
  } catch {
    copyWithEvent("text/html", html);
  }
}

export async function localFile(url: string, signal: AbortSignal) {
  if (import.meta.env.FIREFOX) return readFirefoxLocalFile(url, signal);
  const result = await send({ kind: "file.read", url }, 10_000);
  return new Blob([fromBase64(result.bytes)], { type: result.mime });
}

export function pageResource(url: string, signal: AbortSignal) {
  return readPageResource(url, {
    signal,
    localFile:
      location.protocol === "file:"
        ? (source) => localFile(source, signal)
        : undefined,
  });
}

const fonts = new Map<string, Promise<ArrayBuffer>>();
export function bundledFont(file: string) {
  const cached = fonts.get(file);
  if (cached) return cached;
  const bytes = send({ kind: "font.read", file }, 8000)
    .then((data) => fromBase64(data).buffer)
    .catch((error) => {
      fonts.delete(file);
      throw error;
    });
  fonts.set(file, bytes);
  return bytes;
}
