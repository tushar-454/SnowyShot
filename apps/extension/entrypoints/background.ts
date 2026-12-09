import { fromBase64, toBase64 } from "@snowyshot/engine/bytes";
import { defineBackground } from "wxt/utils/define-background";
import { sceneSchema, maxCaptureBytes } from "@snowyshot/engine/scene";
import { requests, type Action, type Request } from "../lib/messages";
import { getSettings } from "../lib/settings";
import { deleteScreenshot, stashScreenshot, storeCapture } from "../lib/db";
import {
  captureScreen,
  hasEmulation,
  registerDebuggerCleanup,
  setDevice,
} from "../lib/debugger";
import { localResource, readLocalFile } from "../lib/files";

const filesInProgress = new Map<number, number>();
const actionsInProgress = new Map<number, Promise<void>>();

async function openInTab(tab: chrome.tabs.Tab, action: Action) {
  if (tab.id == null || !tab.url || !/^(https?|file):/.test(tab.url)) {
    throw new Error("Open a webpage or a local HTML file to use SnowyShot.");
  }
  if (
    tab.url.startsWith("file:") &&
    !(await chrome.extension.isAllowedFileSchemeAccess())
  ) {
    throw new Error(
      "Enable Allow access to file URLs in the extension details, then retry.",
    );
  }
  const id = tab.id;
  if (actionsInProgress.has(id)) await actionsInProgress.get(id);
  const job = (async () => {
    try {
      await chrome.scripting.executeScript({
        target: { tabId: id },
        files: ["toolbar.js"],
      });
      await chrome.tabs.sendMessage(
        id,
        { kind: "snowyshot.page", action },
        { frameId: 0 },
      );
    } catch (error) {
      throw new Error(
        `Chromium could not start SnowyShot on this page. ${error instanceof Error ? error.message : ""}`,
      );
    }
  })();
  actionsInProgress.set(id, job);
  try {
    await job;
  } finally {
    if (actionsInProgress.get(id) === job) actionsInProgress.delete(id);
  }
}

const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

async function shotTabs() {
  const { shotTabs } = await chrome.storage.session.get("shotTabs");
  return (shotTabs || {}) as Record<string, string>;
}

/** Stores the PNG locally and opens the extension's preview page for it. */
async function openScreenshot(
  tab: chrome.tabs.Tab,
  request: Extract<Request, { kind: "screenshot.open" }>,
) {
  const bytes = fromBase64(request.png);
  if (
    bytes.length < 33 ||
    bytes.length > 34_000_000 ||
    pngSignature.some((byte, index) => bytes[index] !== byte)
  )
    throw new Error("The screenshot is not a valid PNG image.");
  const id = await stashScreenshot({
    png: new Blob([bytes], { type: "image/png" }),
    width: request.width,
    height: request.height,
  });
  try {
    const created = await chrome.tabs.create({
      url: `${chrome.runtime.getURL("screenshot.html")}?id=${id}`,
      active: true,
      index: tab.index + 1,
      openerTabId: tab.id,
    });
    if (created.id != null) {
      const owners = await shotTabs();
      owners[created.id] = id;
      await chrome.storage.session.set({ shotTabs: owners });
    }
  } catch (error) {
    await deleteScreenshot(id);
    throw error;
  }
  return true;
}

async function releaseScreenshot(tabId: number) {
  const owners = await shotTabs();
  const id = owners[tabId];
  if (!id) return;
  delete owners[tabId];
  await chrome.storage.session.set({ shotTabs: owners });
  await deleteScreenshot(id);
}

async function downloadOwners() {
  const { mediaJobs } = await chrome.storage.session.get("mediaJobs");
  return (mediaJobs || {}) as Record<string, number>;
}

async function handle(
  request: Request,
  sender: chrome.runtime.MessageSender,
): Promise<unknown> {
  if (sender.id !== chrome.runtime.id)
    throw new Error("Untrusted extension sender.");
  if (request.kind === "tab.action") {
    if (sender.url !== chrome.runtime.getURL("popup.html"))
      throw new Error("The toolbar must be opened from SnowyShot.");
    const [tab] = await chrome.tabs.query({
      active: true,
      currentWindow: true,
    });
    if (!tab) throw new Error("No active tab.");
    return openInTab(tab, request.action);
  }
  const tab = sender.tab;
  if (
    !tab ||
    tab.id == null ||
    sender.frameId !== 0 ||
    !sender.url ||
    !/^(https?|file):/.test(sender.url)
  ) {
    throw new Error("The page context is unavailable.");
  }
  const id = tab.id;
  switch (request.kind) {
    case "capture.save": {
      const settings = await getSettings();
      if (!settings.history) return false;
      const scene = sceneSchema.parse(request.scene);
      const bytes = fromBase64(request.bytes);
      if (!bytes.length || bytes.length > maxCaptureBytes)
        throw new Error("Invalid capture size.");
      await storeCapture({ scene, bytes }, settings.retention);
      return true;
    }
    case "font.read": {
      const response = await fetch(
        chrome.runtime.getURL(`fonts/${request.file}`),
      );
      if (!response.ok) throw new Error("The bundled font couldn't be read.");
      return toBase64(new Uint8Array(await response.arrayBuffer()));
    }
    case "file.read": {
      if (!(await getSettings()).localAssets || !tab.active)
        throw new Error("Local asset reading is unavailable for this tab.");
      const count = filesInProgress.get(id) ?? 0;
      if (count >= 3)
        throw new Error("Too many concurrent local resource requests.");
      filesInProgress.set(id, count + 1);
      try {
        return await readLocalFile(id, sender.url, request.url);
      } finally {
        const remaining = (filesInProgress.get(id) ?? 1) - 1;
        if (remaining) filesInProgress.set(id, remaining);
        else filesInProgress.delete(id);
      }
    }
    case "screen.capture":
      return captureScreen(
        { ...tab, id },
        request.mode,
        request.highResolution,
        request.rect,
      );
    case "shortcuts":
      return chrome.commands.getAll();
    case "screenshot.open":
      return openScreenshot(tab, request);
    case "screen.status":
      return hasEmulation(id);
    case "emulate":
      if (!tab.active && request.device)
        throw new Error("Activate this tab to emulate a device.");
      return setDevice(id, request.device);
    case "media.download": {
      if (
        !tab.active ||
        !(await chrome.permissions.contains({ permissions: ["downloads"] }))
      ) {
        throw new Error(
          "Enable download controls in SnowyShot settings first.",
        );
      }
      const url = new URL(request.url);
      if (url.protocol === "file:") localResource(sender.url, url.href);
      else if (
        !["https:", "http:"].includes(url.protocol) ||
        url.username ||
        url.password
      )
        throw new Error("Unsupported media source.");
      const owners = await downloadOwners();
      if (Object.keys(owners).length > 40)
        throw new Error("Finish an active download before starting another.");
      const downloadId = await chrome.downloads.download({
        url: url.href,
        saveAs: true,
        conflictAction: "uniquify",
      });
      owners[downloadId] = id;
      await chrome.storage.session.set({ mediaJobs: owners });
      return downloadId;
    }
    case "media.status":
    case "media.cancel": {
      const owners = await downloadOwners();
      if (owners[request.id] !== id)
        throw new Error("This media download belongs to another tab.");
      if (request.kind === "media.cancel")
        return chrome.downloads.cancel(request.id);
      const [result] = await chrome.downloads.search({ id: request.id });
      if (!result)
        throw new Error("The browser download is no longer available.");
      if (result.state !== "in_progress") {
        delete owners[request.id];
        await chrome.storage.session.set({ mediaJobs: owners });
      }
      return {
        bytes: result.bytesReceived,
        total: result.totalBytes,
        state: result.state,
        error: result.error,
      };
    }
  }
}

export default defineBackground(() => {
  registerDebuggerCleanup();
  chrome.tabs.onRemoved.addListener((tabId) => {
    void releaseScreenshot(tabId).catch(() => {});
  });
  chrome.runtime.onMessage.addListener((message: unknown, sender, respond) => {
    const parsed = requests.safeParse(message);
    if (!parsed.success) return false;
    void handle(parsed.data, sender).then(
      (value) => respond({ ok: true, value }),
      (error) =>
        respond({
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        }),
    );
    return true;
  });
  chrome.commands.onCommand.addListener((command, tab) => {
    const actions: Partial<Record<string, Action>> = {
      "open-toolbar": "toggle",
      "select-element": "select",
      "capture-page": "capture",
      "capture-viewport": "screenshot",
      inspect: "inspect",
      measure: "measure",
      color: "color",
    };
    const action = actions[command];
    if (tab && action)
      void openInTab(tab, action).catch(async (error) => {
        if (tab.id != null)
          await chrome.action
            .setBadgeText({ tabId: tab.id, text: "!" })
            .catch(() => {});
        console.warn(error);
      });
  });
});
