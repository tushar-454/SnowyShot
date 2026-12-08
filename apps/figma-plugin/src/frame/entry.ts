import { SnowyEngine } from "@snowyshot/engine";
import { toNativeScene, type NativeFrameNode } from "@snowyshot/engine/native";
import { settle } from "../renderer/render-stability";
import {
  frameInit,
  frameReady,
  type FrameMessage,
  type ParentToFrame,
} from "./protocol";

/**
 * Runs inside the sandboxed render frame (opaque origin, scripts limited to
 * this nonce-protected bundle). The page has no scripts of its own: the
 * sanitizer removed them and the CSP blocks them. This code measures the
 * rendered page with SnowyEngine and sends a normalized scene to the UI over
 * a private MessagePort. It never touches the network or the Figma API.
 */

const rgba =
  /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i;
const internalWarning = /^Font metrics approximated/;

function pageBackground() {
  for (const el of [document.documentElement, document.body]) {
    const match = rgba.exec(getComputedStyle(el).backgroundColor.trim());
    if (!match) continue;
    const raw = match[4];
    const alpha =
      raw === undefined
        ? 1
        : raw.endsWith("%")
          ? parseFloat(raw) / 100
          : parseFloat(raw);
    if (alpha > 0)
      return {
        r: +match[1]! / 255,
        g: +match[2]! / 255,
        b: +match[3]! / 255,
        a: alpha,
      };
  }
  return undefined;
}

function start(port: MessagePort) {
  const send = (message: FrameMessage, transfer: Transferable[] = []) =>
    port.postMessage(message, transfer);
  const waiting = new Map<
    number,
    { resolve: (b: ArrayBuffer) => void; reject: (e: Error) => void }
  >();
  let counter = 0;
  const bundledFont = (name: string) =>
    new Promise<ArrayBuffer>((resolve, reject) => {
      const id = ++counter;
      waiting.set(id, { resolve, reject });
      send({ t: "font", id, name });
    });

  async function run(options: Extract<ParentToFrame, { t: "run" }>["options"]) {
    const warnings = new Set<string>();
    const warn = (message: string) => {
      if (warnings.size < 150) warnings.add(message.slice(0, 380));
    };
    const controller = new AbortController();
    try {
      const report = await settle(document, window, controller.signal, warn);
      const engine = new SnowyEngine();
      const conversion = await engine.convert({
        roots: [document.body],
        fullPage: true,
        autoLayout: options.autoLayout,
        includeFields: true,
        signal: controller.signal,
        bundledFont,
        progress: (stage, percent) => send({ t: "progress", stage, percent }),
      });
      const title =
        document.title.trim().slice(0, 200) || options.fallbackTitle;
      const bundle = toNativeScene(conversion.document, { title });
      const root = bundle.nodes[bundle.scene.roots[0] ?? 0];
      if (root?.type === "FRAME") {
        if (options.rootName) root.name = options.rootName.slice(0, 200);
        // The browser paints the <html>/<body> background across the whole
        // canvas, beyond the body box. Carry it onto the root frame unless the
        // engine already produced a gradient or image background.
        const canvas = pageBackground();
        const plain = root.fills.every((fill) => fill.type === "SOLID");
        const empty = !root.fills.some(
          (fill) => fill.type !== "SOLID" || fill.color.a > 0,
        );
        if ((canvas && plain) || empty) {
          const shade = options.scheme === "dark" ? 0.07 : 1;
          (root as NativeFrameNode).fills = [
            {
              type: "SOLID",
              color: canvas ?? { r: shade, g: shade, b: shade, a: 1 },
              opacity: 1,
              visible: true,
              blend: "NORMAL",
            },
          ];
        }
      }
      for (const w of conversion.scene.warnings)
        if (!internalWarning.test(w)) warn(w);
      send(
        {
          t: "result",
          scene: bundle.scene,
          nodes: bundle.nodes,
          assets: bundle.assets,
          report,
          title,
          elements: conversion.scene.counts.elements,
          warnings: [...warnings],
        },
        bundle.assets.map((asset) => asset.bytes.buffer as ArrayBuffer),
      );
    } catch (error) {
      send({
        t: "error",
        message:
          error instanceof Error
            ? error.message.slice(0, 500)
            : "Conversion failed.",
      });
    }
  }

  port.onmessage = (event: MessageEvent<ParentToFrame>) => {
    const message = event.data;
    if (message.t === "run") {
      void run(message.options);
    } else if (message.t === "font") {
      const entry = waiting.get(message.id);
      waiting.delete(message.id);
      if (message.bytes) entry?.resolve(message.bytes);
      else entry?.reject(new Error(message.error ?? "Font unavailable."));
    }
  };
}

// Handshake: announce readiness, then accept exactly one port from the parent.
window.addEventListener(
  "message",
  (event) => {
    const data = event.data as { type?: string } | null;
    if (event.source !== parent || data?.type !== frameInit || !event.ports[0])
      return;
    start(event.ports[0]);
  },
  { once: false },
);
parent.postMessage({ type: frameReady }, "*");
