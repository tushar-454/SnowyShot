import {
  validateNativeTree,
  type NativeBundle,
} from "@snowyshot/engine/native";
import {
  frameInit,
  frameMessageSchema,
  frameReady,
  type FrameResult,
  type RunOptions,
} from "../frame/protocol";
import { prepareDocument, type PrepareOptions } from "./sanitizer";

export interface FrameRunRequest extends PrepareOptions {
  /** Source of the trusted frame bundle (built from src/frame/entry.ts). */
  frameScript: string;
  options: Omit<RunOptions, "scheme">;
  signal: AbortSignal;
  bundledFont: (name: string) => Promise<ArrayBuffer>;
  progress: (stage: string, percent: number) => void;
  host?: HTMLElement;
  /** Milliseconds to wait for the whole conversion. */
  timeoutMs?: number;
}

export interface FrameOutcome {
  bundle: NativeBundle;
  report: FrameResult["report"];
  title: string;
  elements: number;
  warnings: string[];
  stats: ReturnType<typeof prepareDocument>["stats"];
}

const nonce = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes)).replace(/[^a-z0-9]/gi, "");
};

/**
 * Sanitizes the page, renders it in an isolated frame, and returns the
 * validated native scene. The frame is always removed afterwards.
 *
 * Isolation:
 * - `sandbox="allow-scripts"` without `allow-same-origin`: opaque origin, so
 *   nothing in the frame can read the plugin UI, storage or Figma messages.
 * - CSP `script-src 'nonce-…'`: only the trusted bundle executes; the page's
 *   own scripts and handlers were removed and would be blocked regardless.
 * - CSP blocks every network source; resources are inlined or blocked first.
 * - The frame can only talk over a MessagePort created by this host, and every
 *   message is schema-validated before use.
 */
export async function convertInFrame(
  html: string,
  request: FrameRunRequest,
): Promise<FrameOutcome> {
  const key = nonce();
  const prepared = prepareDocument(html, {
    ...request,
    script: { nonce: key, code: request.frameScript },
  });
  request.signal.throwIfAborted();
  const host = request.host ?? document.body;
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts");
  frame.setAttribute("referrerpolicy", "no-referrer");
  frame.setAttribute("aria-hidden", "true");
  frame.setAttribute("tabindex", "-1");
  frame.setAttribute("scrolling", "no");
  frame.title = "SnowyShot renderer";
  Object.assign(frame.style, {
    position: "fixed",
    left: "-200000px",
    top: "0",
    width: `${request.width}px`,
    height: `${request.height}px`,
    border: "0",
    pointerEvents: "none",
  });
  const channel = new MessageChannel();
  const { port1 } = channel;
  let finished = false;

  const cleanup = () => {
    finished = true;
    port1.onmessage = null;
    port1.close();
    window.removeEventListener("message", onReady);
    frame.srcdoc = "";
    frame.remove();
  };

  let sent = false;
  function onReady(event: MessageEvent) {
    if (event.source !== frame.contentWindow || sent) return;
    if ((event.data as { type?: string } | null)?.type !== frameReady) return;
    sent = true;
    frame.contentWindow?.postMessage({ type: frameInit }, "*", [channel.port2]);
    port1.postMessage({
      t: "run",
      options: { ...request.options, scheme: request.scheme },
    } satisfies import("../frame/protocol").ParentToFrame);
  }

  return new Promise<FrameOutcome>((resolve, reject) => {
    const fail = (error: unknown) => {
      if (finished) return;
      cleanup();
      reject(error);
    };
    const timer = setTimeout(
      () =>
        fail(
          new Error(
            "The page took too long to convert. Try a smaller or simpler file.",
          ),
        ),
      request.timeoutMs ?? 120_000,
    );
    request.signal.addEventListener(
      "abort",
      () => fail(request.signal.reason),
      { once: true },
    );
    port1.onmessage = (event: MessageEvent) => {
      const parsed = frameMessageSchema.safeParse(event.data);
      if (!parsed.success) {
        fail(
          new Error("The renderer returned data SnowyShot could not verify."),
        );
        return;
      }
      const message = parsed.data;
      switch (message.t) {
        case "progress":
          request.progress(message.stage, message.percent);
          return;
        case "font":
          request
            .bundledFont(message.name)
            .then((bytes) =>
              port1.postMessage({ t: "font", id: message.id, bytes }, [bytes]),
            )
            .catch((e: unknown) =>
              port1.postMessage({
                t: "font",
                id: message.id,
                error: e instanceof Error ? e.message : "error",
              }),
            );
          return;
        case "error":
          fail(new Error(message.message));
          return;
        case "result": {
          try {
            const bundle: NativeBundle = {
              scene: message.scene,
              nodes: message.nodes,
              assets: message.assets,
            };
            validateNativeTree(bundle.scene, bundle.nodes);
            for (const asset of bundle.assets) {
              const declared = bundle.scene.assets.find(
                (a) => a.id === asset.id,
              );
              if (
                !declared ||
                declared.size !== asset.bytes.length ||
                declared.mime !== asset.mime
              )
                throw new Error(
                  "An image from the renderer did not match its description.",
                );
            }
            clearTimeout(timer);
            cleanup();
            resolve({
              bundle,
              report: message.report,
              title: message.title,
              elements: message.elements,
              warnings: message.warnings,
              stats: prepared.stats,
            });
          } catch (error) {
            fail(error);
          }
        }
      }
    };
    window.addEventListener("message", onReady);
    frame.addEventListener(
      "error",
      () => fail(new Error("The page could not be rendered.")),
      { once: true },
    );
    frame.srcdoc = prepared.srcdoc;
    host.append(frame);
  }).finally(() => {
    if (!finished) cleanup();
  });
}
