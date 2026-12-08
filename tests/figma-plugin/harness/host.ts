import { createMockFigma, dump, MockNode } from "../mocks/figma";

/**
 * Hosts the real built plugin the way Figma does: ui.html runs in a
 * null-origin iframe, and code.js runs in the page with a mock `figma`.
 */
declare global {
  interface Window {
    host: {
      start(options?: Parameters<typeof createMockFigma>[0]): Promise<void>;
      dump(): unknown;
      log(): string[];
      page(): MockNode;
      uiFrame(): HTMLIFrameElement;
      release(): void;
      resize(width: number, height: number): void;
      images(): Record<string, string>;
    };
  }
}

let mock: ReturnType<typeof createMockFigma>;
let frame: HTMLIFrameElement;

window.host = {
  async start(options) {
    mock = createMockFigma(options);
    const [uiHtml, code] = await Promise.all([
      fetch("/plugin/ui.html").then((r) => r.text()),
      fetch("/plugin/code.js").then((r) => r.text()),
    ]);
    frame = document.createElement("iframe");
    frame.id = "plugin-ui";
    // No allow-same-origin: the UI gets an opaque ("null") origin like in Figma.
    frame.setAttribute(
      "sandbox",
      "allow-scripts allow-modals allow-forms allow-popups allow-downloads",
    );
    Object.assign(frame.style, {
      width: "420px",
      height: "560px",
      border: "0",
    });
    window.addEventListener("message", (event) => {
      if (event.source !== frame.contentWindow) return;
      const data = (event.data as { pluginMessage?: unknown })?.pluginMessage;
      if (data !== undefined) mock.api.ui.onmessage?.(data);
    });
    (mock.api as unknown as { __toUi: (m: unknown) => void }).__toUi = (
      message,
    ) => {
      frame.contentWindow?.postMessage({ pluginMessage: message }, "*");
    };
    (window as unknown as { figma: unknown }).figma = mock.api;
    (window as unknown as { __html__: string }).__html__ = uiHtml;
    frame.srcdoc = uiHtml;
    document.body.append(frame);
    // Plugin main thread: the production bundle, unmodified.
    (0, eval)(code);
  },
  dump: () => dump(mock.page),
  log: () => mock.log,
  page: () => mock.page,
  uiFrame: () => frame,
  release: () => mock.release(),
  resize(width, height) {
    Object.assign(frame.style, { width: `${width}px`, height: `${height}px` });
  },

  images: () =>
    Object.fromEntries(
      [...MockNode.images].map(([hash, bytes]) => [
        hash,
        btoa(String.fromCharCode(...bytes)),
      ]),
    ),
};
