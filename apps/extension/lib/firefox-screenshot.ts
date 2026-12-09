import { extensionApi } from "./extension-api";
import type { Request } from "./messages";

export async function captureFirefox(
  tab: chrome.tabs.Tab & { id: number },
  request: Extract<Request, { kind: "screen.capture" }>,
  sender: chrome.runtime.MessageSender,
) {
  let interrupted = false;
  const onActivation: Parameters<
    typeof extensionApi.tabs.onActivated.addListener
  >[0] = ({ windowId, tabId }) => {
    if (windowId === tab.windowId && tabId !== tab.id) interrupted = true;
  };
  const onUpdate: Parameters<
    typeof extensionApi.tabs.onUpdated.addListener
  >[0] = (tabId, change) => {
    if (tabId === tab.id && (change.status === "loading" || change.url))
      interrupted = true;
  };
  const onRemove = (tabId: number) => {
    if (tabId === tab.id) interrupted = true;
  };
  const assertActive = async () => {
    const [active] = await extensionApi.tabs.query({
      windowId: tab.windowId,
      active: true,
    });
    if (interrupted || active?.id !== tab.id || active.url !== sender.url)
      throw new Error("The capture tab changed. Return to the page and retry.");
  };
  extensionApi.tabs.onActivated.addListener(onActivation);
  extensionApi.tabs.onUpdated.addListener(onUpdate);
  extensionApi.tabs.onRemoved.addListener(onRemove);
  try {
    await assertActive();
    const [frame] = await extensionApi.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => ({
        url: location.href,
        width: document.scrollingElement?.scrollWidth || innerWidth,
        height: document.scrollingElement?.scrollHeight || innerHeight,
        viewportWidth: innerWidth,
        viewportHeight: innerHeight,
        dpr: devicePixelRatio,
      }),
    });
    const metrics = frame?.result;
    if (
      !metrics ||
      metrics.url !== sender.url ||
      (sender.documentId && frame.documentId !== sender.documentId)
    )
      throw new Error(
        "The page changed before capture. Retry on the new page.",
      );

    const { mode, highResolution } = request;
    const box =
      mode === "crop"
        ? request.rect
        : {
            x: 0,
            y: 0,
            width: mode === "full" ? metrics.width : metrics.viewportWidth,
            height: mode === "full" ? metrics.height : metrics.viewportHeight,
          };
    if (!box) throw new Error("The screenshot has no visible area.");
    const x = Math.floor(box.x);
    const y = Math.floor(box.y);
    const width = Math.min(metrics.width, Math.ceil(box.x + box.width)) - x;
    const height = Math.min(metrics.height, Math.ceil(box.y + box.height)) - y;
    if (width <= 0 || height <= 0)
      throw new Error("The screenshot has no visible area.");
    const scale = Math.min(
      highResolution ? metrics.dpr : 1,
      15_000 / Math.max(width, height),
      Math.sqrt(28_000_000 / (width * height)),
    );
    const options = {
      format: "png" as const,
      scale,
      rect: mode === "viewport" ? undefined : { x, y, width, height },
    };
    await assertActive();
    const data = await extensionApi.tabs.captureVisibleTab(
      tab.windowId,
      options,
    );
    await assertActive();
    if (data.length > 42_000_000)
      throw new Error(
        "The screenshot is too large to transfer. Select a smaller region.",
      );
    return data;
  } finally {
    extensionApi.tabs.onActivated.removeListener(onActivation);
    extensionApi.tabs.onUpdated.removeListener(onUpdate);
    extensionApi.tabs.onRemoved.removeListener(onRemove);
  }
}
