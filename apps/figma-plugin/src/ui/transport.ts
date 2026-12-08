import {
  mainMessageSchema,
  type MainMessage,
  type UiMessage,
} from "../shared/messages";

/**
 * UI side of the plugin message channel. Only messages that come from the
 * plugin main thread (`window.parent`) and match the schema are delivered.
 * The render frame also runs in this window's descendants and can post to
 * `window.parent`, but it is never `window.parent` itself, so its messages are
 * dropped here. It talks to the UI only over a private, validated MessagePort.
 */
export interface Transport {
  send(message: UiMessage): void;
  subscribe(handler: (message: MainMessage) => void): () => void;
}

export function createFigmaTransport(): Transport {
  return {
    send(message) {
      parent.postMessage({ pluginMessage: message }, "*");
    },
    subscribe(handler) {
      const listener = (event: MessageEvent) => {
        if (event.source !== window.parent) return;
        const data: unknown = event.data?.pluginMessage;
        const parsed = mainMessageSchema.safeParse(data);
        if (parsed.success) handler(parsed.data);
      };
      window.addEventListener("message", listener);
      return () => window.removeEventListener("message", listener);
    },
  };
}
