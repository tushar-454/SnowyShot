import { extensionApi } from "../lib/extension-api";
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
import { readLocalFile } from "../lib/files";
import { captureFirefox } from "../lib/firefox-screenshot";
import { folderPage } from "../lib/local-folder";
import { fileAccessHelp, localResource } from "../lib/local-resource";

const filesInProgress = new Map<number, number>();
const actionsInProgress = new Map<number, Promise<void>>();

const unavailable = "Open a webpage or a local HTML file to use SnowyShot.";

/** Starts the toolbar in a tab (or forwards an action to a running toolbar). */
async function openInTab(tab: chrome.tabs.Tab, action: Action) {
  if (tab.id == null || !tab.url || !/^(https?|file):/.test(tab.url)) {
    throw new Error(unavailable);
  }
  if (
    tab.url.startsWith("file:") &&
    !(await extensionApi.extension.isAllowedFileSchemeAccess())
  ) {
    throw new Error(fileAccessHelp);
  }
  const id = tab.id;
  if (actionsInProgress.has(id)) await actionsInProgress.get(id);
  const job = (async () => {
    let failure: unknown;
    // The toolbar script shares the isolated world with this probe, so it
    // can tell a live toolbar from a page that has none yet.
    const running = async () => {
      const [probe] = await extensionApi.scripting.executeScript({
        target: { tabId: id },
        func: () => Boolean((globalThis as { snowyShot?: unknown }).snowyShot),
      });
      return probe?.result === true;
    };
    // A toolbar that finished closing between the probe and the message has
    // no listener left. The next attempt notices and starts a fresh instance.
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const alive = await running();
        if (!alive)
          await extensionApi.scripting.executeScript({
            target: { tabId: id },
            files: ["toolbar.js"],
          });
        await extensionApi.tabs.sendMessage(
          id,
          {
            kind: "snowyshot.page",
            // A new toolbar starts open, so the shortcut that created it must
            // not toggle it shut again.
            action: action === "toggle" && !alive ? "open" : action,
          },
          { frameId: 0 },
        );
        return;
      } catch (error) {
        failure = error;
      }
    }
    throw new Error(
      `SnowyShot could not start on this page. ${failure instanceof Error ? failure.message : ""}`,
    );
  })();
  actionsInProgress.set(id, job);
  try {
    await job;
  } finally {
    if (actionsInProgress.get(id) === job) actionsInProgress.delete(id);
  }
}

const idleTitle = "Open SnowyShot";

/** Runs an action from the browser action or a shortcut, never throwing. */
async function launch(tab: chrome.tabs.Tab | undefined, action: Action) {
  if (!tab || tab.id == null) return;
  const tabId = tab.id;
  try {
    await openInTab(tab, action);
    await extensionApi.action.setBadgeText({ tabId, text: "" });
    await extensionApi.action.setTitle({ tabId, title: idleTitle });
  } catch (error) {
    // The badge and tooltip are per tab and reset when the tab navigates.
    const message = error instanceof Error ? error.message : unavailable;
    await Promise.all([
      extensionApi.action.setBadgeText({ tabId, text: "!" }),
      extensionApi.action.setBadgeBackgroundColor({ tabId, color: "#b45309" }),
      extensionApi.action.setTitle({ tabId, title: `SnowyShot: ${message}` }),
    ]).catch(() => {});
  }
}

const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

async function shotTabs() {
  const { shotTabs } = await extensionApi.storage.session.get("shotTabs");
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
    const created = await extensionApi.tabs.create({
      url: `${extensionApi.runtime.getURL("screenshot.html")}?id=${id}`,
      active: true,
      index: tab.index + 1,
      openerTabId: tab.id,
    });
    if (created.id != null) {
      const owners = await shotTabs();
      owners[created.id] = id;
      await extensionApi.storage.session.set({ shotTabs: owners });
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
  await extensionApi.storage.session.set({ shotTabs: owners });
  await deleteScreenshot(id);
}

async function downloadOwners() {
  const { mediaJobs } = await extensionApi.storage.session.get("mediaJobs");
  return (mediaJobs || {}) as Record<string, number>;
}

async function handle(
  request: Request,
  sender: chrome.runtime.MessageSender,
): Promise<unknown> {
  if (sender.id !== extensionApi.runtime.id)
    throw new Error("Untrusted extension sender.");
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
        extensionApi.runtime.getURL(`fonts/${request.file}`),
      );
      if (!response.ok) throw new Error("The bundled font couldn't be read.");
      return toBase64(new Uint8Array(await response.arrayBuffer()));
    }
    case "file.read": {
      if (
        import.meta.env.FIREFOX ||
        !(await getSettings()).localAssets ||
        !tab.active
      )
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
    case "local-folder.open": {
      if (
        !import.meta.env.FIREFOX ||
        !tab.active ||
        !sender.url.startsWith("file:") ||
        !sender.documentId ||
        !(await extensionApi.extension.isAllowedFileSchemeAccess()) ||
        !(await getSettings()).localAssets
      )
        throw new Error(
          "Open the folder picker from an active local page with file access enabled.",
        );
      const picker = new URL(extensionApi.runtime.getURL(folderPage));
      picker.search = new URLSearchParams({
        tabId: String(id),
        documentId: sender.documentId,
        token: request.token,
      }).toString();
      await extensionApi.tabs.create({
        url: picker.href,
        windowId: tab.windowId,
        index: tab.index + 1,
        openerTabId: id,
      });
      return;
    }
    case "screen.capture":
      if (import.meta.env.FIREFOX)
        return captureFirefox({ ...tab, id }, request, sender);
      return captureScreen(
        { ...tab, id },
        request.mode,
        request.highResolution,
        request.rect,
      );
    case "shortcuts":
      return extensionApi.commands.getAll();
    case "screenshot.open":
      return openScreenshot(tab, request);
    case "screen.status":
      return !import.meta.env.FIREFOX && hasEmulation(id);
    case "emulate":
      if (import.meta.env.FIREFOX) {
        if (request.device)
          throw new Error(
            "Use the Responsive preview to capture a device layout.",
          );
        return;
      }
      if (!tab.active && request.device)
        throw new Error("Activate this tab to emulate a device.");
      return setDevice(id, request.device);
    case "media.download": {
      if (
        !tab.active ||
        !(await extensionApi.permissions.contains({
          permissions: ["downloads"],
        }))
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
      const downloadId = await extensionApi.downloads.download({
        url: url.href,
        saveAs: true,
        conflictAction: "uniquify",
      });
      owners[downloadId] = id;
      await extensionApi.storage.session.set({ mediaJobs: owners });
      return downloadId;
    }
    case "media.status":
    case "media.cancel": {
      const owners = await downloadOwners();
      if (owners[request.id] !== id)
        throw new Error("This media download belongs to another tab.");
      if (request.kind === "media.cancel")
        return extensionApi.downloads.cancel(request.id);
      const [result] = await extensionApi.downloads.search({ id: request.id });
      if (!result)
        throw new Error("The browser download is no longer available.");
      if (result.state !== "in_progress") {
        delete owners[request.id];
        await extensionApi.storage.session.set({ mediaJobs: owners });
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
  if (!import.meta.env.FIREFOX) registerDebuggerCleanup();
  extensionApi.tabs.onRemoved.addListener((tabId) => {
    void releaseScreenshot(tabId).catch(() => {});
  });
  extensionApi.runtime.onMessage.addListener(
    (message: unknown, sender, respond) => {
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
    },
  );
  extensionApi.action.onClicked.addListener((tab) => {
    void launch(tab, "open");
  });
  extensionApi.commands.onCommand.addListener((command, tab) => {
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
    if (action) void launch(tab, action);
  });
});
