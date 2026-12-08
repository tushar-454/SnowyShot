import type { Device, Rect } from "./messages";

const owned = new Set<number>();
const jobs = new Map<number, Promise<unknown>>();
const emulated = new Set<number>();

function serial<T>(tabId: number, task: () => Promise<T>): Promise<T> {
  const job = (jobs.get(tabId) ?? Promise.resolve()).catch(() => {}).then(task);
  jobs.set(tabId, job);
  const finish = () => {
    if (jobs.get(tabId) === job) jobs.delete(tabId);
  };
  void job.then(finish, finish);
  return job;
}

function command<T>(
  tabId: number,
  name: string,
  params?: Record<string, unknown>,
) {
  return chrome.debugger.sendCommand({ tabId }, name, params) as Promise<T>;
}

async function attach(tabId: number) {
  if (owned.has(tabId)) return;
  try {
    await chrome.debugger.attach({ tabId }, "1.3");
    owned.add(tabId);
  } catch (error) {
    throw new Error(
      `Chromium could not attach the debugger. Close DevTools or any competing debugger and retry. ${error instanceof Error ? error.message : ""}`,
    );
  }
}

async function detach(tabId: number) {
  emulated.delete(tabId);
  if (!owned.delete(tabId)) return;
  await chrome.debugger.detach({ tabId }).catch(() => {});
}

let recovery: Promise<void> | undefined;
function restoreAfterRestart() {
  return (recovery ??= chrome.storage.session
    .get("responsiveTab")
    .then(async ({ responsiveTab }) => {
      if (typeof responsiveTab === "number") {
        // A restarted worker may reconnect to an existing debugger session.
        await command(
          responsiveTab,
          "Emulation.clearDeviceMetricsOverride",
        ).catch(() => {});
        await chrome.debugger.detach({ tabId: responsiveTab }).catch(() => {});
        await chrome.storage.session.remove("responsiveTab");
      }
    }));
}

export function setDevice(tabId: number, device: Device | null) {
  return serial(tabId, async () => {
    await restoreAfterRestart();
    if (!device) {
      try {
        if (emulated.has(tabId)) {
          await command(tabId, "Emulation.clearDeviceMetricsOverride");
          await command(tabId, "Emulation.setTouchEmulationEnabled", {
            enabled: false,
          });
        }
      } finally {
        await detach(tabId);
        const { responsiveTab } =
          await chrome.storage.session.get("responsiveTab");
        if (responsiveTab === tabId)
          await chrome.storage.session.remove("responsiveTab");
      }
      return;
    }
    await attach(tabId);
    try {
      await chrome.storage.session.set({ responsiveTab: tabId });
      await command(tabId, "Emulation.setDeviceMetricsOverride", {
        ...device,
        screenWidth: device.width,
        screenHeight: device.height,
        screenOrientation:
          device.width > device.height
            ? { type: "landscapePrimary", angle: 90 }
            : { type: "portraitPrimary", angle: 0 },
      });
      await command(tabId, "Emulation.setTouchEmulationEnabled", {
        enabled: device.mobile,
      });
      emulated.add(tabId);
    } catch (error) {
      await detach(tabId);
      await chrome.storage.session.remove("responsiveTab");
      throw error;
    }
  });
}

export function registerDebuggerCleanup() {
  chrome.debugger.onDetach.addListener(({ tabId }) => {
    if (tabId === undefined) return;
    owned.delete(tabId);
    emulated.delete(tabId);
  });
  chrome.tabs.onActivated.addListener(({ tabId }) => {
    for (const id of emulated)
      if (id !== tabId) void setDevice(id, null).catch(() => {});
  });
  chrome.tabs.onUpdated.addListener((tabId, change) => {
    if (change.status === "loading" && owned.has(tabId))
      void setDevice(tabId, null).catch(() => {});
  });
  chrome.tabs.onRemoved.addListener((tabId) => {
    owned.delete(tabId);
    emulated.delete(tabId);
    if (jobs.has(tabId)) void setDevice(tabId, null).catch(() => {});
  });
}

export function hasEmulation(tabId: number) {
  return emulated.has(tabId);
}

export function withDebugger<T>(
  tabId: number,
  task: (
    call: <R>(name: string, params?: Record<string, unknown>) => Promise<R>,
  ) => Promise<T>,
) {
  return serial(tabId, async () => {
    await restoreAfterRestart();
    await attach(tabId);
    try {
      return await task((name, params) => command(tabId, name, params));
    } finally {
      if (!emulated.has(tabId)) await detach(tabId);
    }
  });
}

export async function captureScreen(
  tab: chrome.tabs.Tab & { id: number },
  mode: "viewport" | "full" | "crop",
  highResolution: boolean,
  rect?: Rect,
) {
  const active = async () =>
    (await chrome.tabs.query({ windowId: tab.windowId, active: true }))[0]
      ?.id === tab.id;
  if (!tab.active || !(await active()))
    throw new Error("Return to the capture tab before taking a screenshot.");
  if (mode === "viewport") {
    const captureVisible = () =>
      chrome.tabs.captureVisibleTab(tab.windowId, {
        format: "png",
      });
    const captureWithDebugger = () =>
      withDebugger(tab.id, async (call) => {
        // The debugger notice can shrink the browser's visible surface.
        // Restore the original viewport size and capture that single surface.
        const resized = !!rect && !emulated.has(tab.id);
        if (resized) {
          await call("Emulation.setDeviceMetricsOverride", {
            width: Math.round(rect.width),
            height: Math.round(rect.height),
            deviceScaleFactor: 0,
            mobile: false,
          });
          await new Promise((resolve) => setTimeout(resolve, 120));
        }
        try {
          const { data } = await call<{ data: string }>(
            "Page.captureScreenshot",
            {
              format: "png",
              fromSurface: true,
              captureBeyondViewport: false,
            },
          );
          return `data:image/png;base64,${data}`;
        } finally {
          if (resized)
            await call("Emulation.clearDeviceMetricsOverride").catch(() => {});
        }
      });
    // Attaching the debugger can disrupt the composited viewport. Use the
    // active-tab surface first unless a device override is already in effect.
    const image = emulated.has(tab.id)
      ? await captureWithDebugger().catch(captureVisible)
      : await captureVisible().catch(captureWithDebugger);
    if (!(await active()))
      throw new Error("The active tab changed during capture.");
    return image;
  }

  return withDebugger(tab.id, async (call) => {
    const { cssContentSize, cssVisualViewport } = await call<{
      cssContentSize: Rect;
      cssVisualViewport: { scale: number };
    }>("Page.getLayoutMetrics");
    const box = mode === "full" ? cssContentSize : rect;
    if (!box || box.width <= 0 || box.height <= 0)
      throw new Error("The screenshot has no visible area.");
    const width = Math.ceil(box.width);
    const height = Math.ceil(box.height);
    const dpr = await call<{ result: { value?: number } }>("Runtime.evaluate", {
      expression: "window.devicePixelRatio",
      returnByValue: true,
      throwOnSideEffect: true,
    })
      .then((response) => response.result.value ?? 1)
      .catch(() => 1);
    const outputScale = highResolution ? dpr : 1;
    const clamp = Math.min(
      1,
      15_000 / (Math.max(width, height) * outputScale),
      Math.sqrt(28_000_000 / (width * height * outputScale ** 2)),
    );
    const { data } = await call<{ data: string }>("Page.captureScreenshot", {
      format: "png",
      fromSurface: true,
      captureBeyondViewport: true,
      clip: {
        x: box.x,
        y: box.y,
        width,
        height,
        scale: (outputScale * clamp) / dpr / (cssVisualViewport?.scale || 1),
      },
    });
    if (data.length > 42_000_000)
      throw new Error(
        "The screenshot is too large to transfer. Select a smaller region.",
      );
    return `data:image/png;base64,${data}`;
  });
}
