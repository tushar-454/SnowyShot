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
  open: (page: Page, action?: Action) => Promise<void>;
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
      args: cdpInstall
        ? ["--enable-unsafe-extension-debugging"]
        : [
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
      const open = async (tab: Page, action: Action = "open") => {
        await tab.bringToFront();
        const controller = await context.newPage();
        await controller.goto(`chrome-extension://${id}/popup.html`);
        await expect(
          controller.getByRole("heading", { name: "SnowyShot" }),
        ).toBeVisible();
        await tab.bringToFront();
        const response = await controller.evaluate(
          (action) =>
            chrome.runtime.sendMessage({ kind: "tab.action", action }),
          action,
        );
        await controller.close();
        expect(response).toEqual({ ok: true });
        if (action !== "toggle")
          await expect(
            tab.getByRole("toolbar", { name: "SnowyShot tools" }),
          ).toBeVisible();
      };
      const activateBrowserAction = async (target: Page) => {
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
      await use({ context, id, setFileAccess, open, activateBrowserAction });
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
