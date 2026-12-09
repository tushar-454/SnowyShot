import {
  chromium,
  expect,
  test as base,
  type BrowserContext,
  type Page,
} from "@playwright/test";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import type { Action } from "../../apps/extension/lib/messages";
import { pathToFileURL } from "node:url";

const extensionPath = resolve("apps/extension/.output/chrome-mv3");
export const offlineFixture = pathToFileURL(
  resolve("tests/fixtures/offline/index.html"),
).href;

type Installed = {
  context: BrowserContext;
  id: string;
  setFileAccess: (allowed?: boolean) => Promise<void>;
  activateBrowserAction: (page: Page) => Promise<void>;
  /** Starts the toolbar like a click on the browser icon, if it is not there. */
  open: (page: Page, action?: Action) => Promise<void>;
  /** Delivers a page command, as the background does for a shortcut. */
  command: (page: Page, action: Action) => Promise<void>;
  /** The badge text the extension shows for a tab. */
  badge: (page: Page) => Promise<string>;
};

export const test = base.extend<{
  cdpInstall: boolean;
  extension: Installed;
}>({
  cdpInstall: [process.env.SNOWY_CDP_INSTALL === "1", { option: true }],
  extension: async ({ cdpInstall }, use) => {
    const profile = await mkdtemp(resolve(tmpdir(), "snowyshot-browser-"));
    const executablePath = process.env.SNOWY_BROWSER;
    const context = await chromium.launchPersistentContext(profile, {
      ...(executablePath ? { executablePath } : { channel: "chromium" }),
      headless: process.env.SNOWY_HEADED !== "1",
      ignoreDefaultArgs: [
        "--disable-extensions",
        "--enable-unsafe-swiftshader",
      ],
      // The browser-action click goes through Extensions.triggerAction.
      args: cdpInstall
        ? ["--enable-unsafe-extension-debugging"]
        : [
            "--enable-unsafe-extension-debugging",
            `--disable-extensions-except=${extensionPath}`,
            `--load-extension=${extensionPath}`,
          ],
      viewport: { width: 1080, height: 710 },
      acceptDownloads: true,
    });
    try {
      let id: string;
      if (cdpInstall) {
        const browser = context.browser();
        if (!browser)
          throw new Error(
            "A browser-level CDP session is required for branded Chromium.",
          );
        const cdp = await browser.newBrowserCDPSession();
        const response = (await cdp.send(
          "Extensions.loadUnpacked" as never,
          { path: extensionPath } as never,
        )) as unknown as { id: string };
        id = response.id;
      } else {
        const worker =
          context
            .serviceWorkers()
            .find((worker) => worker.url().endsWith("/background.js")) ??
          (await context.waitForEvent("serviceworker", {
            predicate: (worker) => worker.url().endsWith("/background.js"),
          }));
        id = new URL(worker.url()).hostname;
      }
      const setFileAccess = async (allowed = true) => {
        const page = await context.newPage();
        await page.goto("chrome://extensions/");
        const devMode = page.locator("extensions-toolbar #devMode");
        if (
          !(await devMode.evaluate(
            (element) => (element as HTMLInputElement).checked,
          ))
        )
          await devMode.click();
        await page.goto(`chrome://extensions/?id=${id}`);
        await page.evaluate(
          async ({ id: extensionId, allowed }) => {
            const api = chrome as typeof chrome & {
              developerPrivate: {
                updateExtensionConfiguration(change: {
                  extensionId: string;
                  fileAccess: boolean;
                }): Promise<void>;
              };
            };
            await api.developerPrivate.updateExtensionConfiguration({
              extensionId,
              fileAccess: allowed,
            });
          },
          { id, allowed },
        );
        const toggle = page.locator(
          "extensions-detail-view #allow-on-file-urls cr-toggle",
        );
        await expect
          .poll(() =>
            toggle.evaluate((element) => (element as HTMLInputElement).checked),
          )
          .toBe(allowed);
        await page.close();
      };
      const triggerAction = async (target: Page) => {
        await target.bringToFront();
        const browser = context.browser();
        if (!browser) throw new Error("Browser target unavailable.");
        const session = await browser.newBrowserCDPSession();
        try {
          const { targetInfos } = await session.send("Target.getTargets", {
            filter: [{ type: "tab" }, { exclude: true }],
          });
          const tab = targetInfos.find(
            (candidate) =>
              candidate.type === "tab" && candidate.url === target.url(),
          );
          if (!tab)
            throw new Error(
              `No browser tab target for ${target.url()} (${targetInfos.map((info) => info.url).join(", ")}).`,
            );
          await session.send(
            "Extensions.triggerAction" as never,
            { id, targetId: tab.targetId } as never,
          );
        } finally {
          await session.detach();
        }
      };
      // The page is in front when this runs, so its tab is the active one.
      // (Querying by URL would need the "tabs" permission to match.)
      // Reloading the extension (the file-access toggle does) leaves the old
      // worker in Playwright's list until it notices; evaluating on it throws
      // "No SW". Try the newest worker first and treat a dead one as "no badge
      // yet", so polling callers retry instead of failing.
      const badgeOf = async () => {
        const workers = context
          .serviceWorkers()
          .filter((candidate) => candidate.url().endsWith("/background.js"))
          .reverse();
        for (const worker of workers) {
          try {
            return await worker.evaluate(async () => {
              const [active] = await chrome.tabs.query({ active: true });
              return active?.id === undefined
                ? ""
                : chrome.action.getBadgeText({ tabId: active.id });
            });
          } catch {
            // Stale or restarting worker: fall through to the next one.
          }
        }
        return "";
      };
      // Chrome's debugging hook sometimes drops a click made right after a
      // tab is created: the extension never sees it. Real icon clicks are not
      // affected. Re-send until the click shows its effect (a toolbar, or the
      // failure badge); extra clicks are harmless as the toolbar is a singleton.
      const activateBrowserAction = async (target: Page) => {
        for (let attempt = 0; attempt < 4; attempt++) {
          await triggerAction(target);
          const deadline = Date.now() + 2_500;
          while (Date.now() < deadline) {
            if (
              (await target
                .locator("[data-snowyshot-host]")
                .count()
                .catch(() => 0)) > 0 ||
              (await badgeOf().catch(() => "")) !== ""
            )
              return;
            await new Promise((done) => setTimeout(done, 100));
          }
        }
      };
      const toolbar = (tab: Page) =>
        tab.getByRole("toolbar", { name: "SnowyShot tools" });
      const command = async (tab: Page, action: Action) => {
        await tab.bringToFront();
        const controller = await context.newPage();
        await controller.goto(`chrome-extension://${id}/options.html`);
        await tab.bringToFront();
        const delivered = await controller.evaluate(async (action) => {
          const [active] = await chrome.tabs.query({ active: true });
          if (active?.id === undefined) return false;
          return chrome.tabs.sendMessage(
            active.id,
            { kind: "snowyshot.page", action },
            { frameId: 0 },
          );
        }, action);
        await controller.close();
        expect(delivered).toBe(true);
      };
      const open = async (tab: Page, action: Action = "open") => {
        await tab.bringToFront();
        if (!(await toolbar(tab).isVisible())) await activateBrowserAction(tab);
        await expect(toolbar(tab)).toBeVisible();
        if (action !== "open") await command(tab, action);
      };
      const badge = async (tab: Page) => {
        await tab.bringToFront();
        return badgeOf();
      };
      await use({
        context,
        id,
        setFileAccess,
        open,
        command,
        badge,
        activateBrowserAction,
      });
    } finally {
      await context.close();
      await rm(profile, { recursive: true, force: true });
    }
  },
});

/** Opens an entry of the more-tools menu on the toolbar. */
export async function openMore(page: Page, item: string) {
  await page.getByRole("button", { name: "More tools", exact: true }).click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
}

export async function archiveFrom(page: Page) {
  const panel = page.getByRole("region", { name: "Figma panel" });
  const save = panel.getByRole("button", { name: "Save", exact: true });
  if (!(await save.isVisible())) {
    await page.getByRole("button", { name: "More tools", exact: true }).click();
    await page
      .getByRole("menuitem", { name: "Last capture details", exact: true })
      .click();
  }
  const download = page.waitForEvent("download");
  await save.click();
  const path = await (await download).path();
  return new Blob([new Uint8Array(await readFile(path))]);
}

export { expect };
