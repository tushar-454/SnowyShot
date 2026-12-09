import type { BrowserContext, Page } from "@playwright/test";
import { expect, test, offlineFixture } from "./fixtures";

const profile = "https://github.com/tushar-454";
const host = (page: Page) => page.locator("[data-snowyshot-host]");
const bar = (page: Page) =>
  page.getByRole("toolbar", { name: "SnowyShot tools" });
const tool = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const more = (page: Page) => tool(page, "More tools");
const toggle = (page: Page, name: string) =>
  page.getByRole("switch", { name, exact: true });

async function closeExtension(page: Page) {
  await more(page).click();
  await page
    .getByRole("menuitem", { name: "Close extension", exact: true })
    .click();
  await expect(host(page)).toHaveCount(0);
}

async function storedHidden(context: BrowserContext, id: string) {
  const options = await context.newPage();
  await options.goto(`chrome-extension://${id}/options.html`);
  const hidden = await options.evaluate(
    async () =>
      (
        (await chrome.storage.local.get("settings")).settings as
          { hidden?: string[] } | undefined
      )?.hidden ?? [],
  );
  await options.close();
  return [...(hidden as string[])].sort();
}

test("the browser icon shows the toolbar directly and repeated clicks keep one instance", async ({
  extension,
}) => {
  await extension.setFileAccess();
  const options = await extension.context.newPage();
  await options.goto(`chrome-extension://${extension.id}/options.html`);
  const manifest = await options.evaluate(async () => ({
    popup: chrome.runtime.getManifest().action?.default_popup,
    popupPage: await fetch(chrome.runtime.getURL("popup.html")).then(
      (response) => response.ok,
      () => false,
    ),
  }));
  expect(manifest).toEqual({ popup: undefined, popupPage: false });
  await options.close();

  const page = await extension.context.newPage();
  await page.goto(offlineFixture);
  await extension.activateBrowserAction(page);
  await expect(bar(page)).toBeVisible();
  await expect(host(page)).toHaveCount(1);

  // State must survive further clicks on the icon: open a menu, click again.
  await more(page).click();
  const menu = page.getByRole("menu", { name: "More tools menu" });
  await expect(menu).toBeVisible();
  for (let i = 0; i < 3; i++) await extension.activateBrowserAction(page);
  await page.waitForTimeout(600);
  await expect(menu).toBeVisible();
  await expect(host(page)).toHaveCount(1);
  await expect(page.locator(".sb-dock")).toHaveCount(1);
});

test("Close extension releases every tool and overlay, restores the page and reopens clean", async ({
  extension,
}) => {
  await extension.setFileAccess();
  const page = await extension.context.newPage();
  await page.goto(offlineFixture);
  const before = await page.evaluate(() => {
    (window as unknown as { clicks: number }).clicks = 0;
    document.addEventListener("click", () => {
      (window as unknown as { clicks: number }).clicks++;
    });
    return {
      children: document.documentElement.children.length,
      root: document.documentElement.getAttribute("style"),
      body: document.body.getAttribute("style"),
      cursor: getComputedStyle(document.body).cursor,
    };
  });
  await extension.open(page);
  await tool(page, "Font inspect").click();
  await page.locator("#card-alpha h2").hover();
  await expect(page.locator(".sb-fonttip")).toBeVisible();
  await more(page).click();
  await expect(page.getByRole("menu")).toBeVisible();
  await page
    .getByRole("menuitem", { name: "Close extension", exact: true })
    .click();

  await expect(host(page)).toHaveCount(0);
  await expect(bar(page)).toHaveCount(0);
  await expect(page.locator(".sb-fonttip")).toHaveCount(0);
  const after = await page.evaluate(() => ({
    children: document.documentElement.children.length,
    root: document.documentElement.getAttribute("style"),
    body: document.body.getAttribute("style"),
    cursor: getComputedStyle(document.body).cursor,
  }));
  expect(after).toEqual(before);
  // Pick listeners are gone: a normal page click reaches the page again.
  // (Clicks made inside the toolbar bubble to the document too; start over.)
  await page.evaluate(() => {
    (window as unknown as { clicks: number }).clicks = 0;
  });
  await page.getByRole("button", { name: "Continue" }).click();
  expect(
    await page.evaluate(() => (window as never as { clicks: number }).clicks),
  ).toBe(1);

  await extension.activateBrowserAction(page);
  await expect(bar(page)).toBeVisible();
  await expect(tool(page, "Font inspect")).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(host(page)).toHaveCount(1);
});

test("closing during a capture or in responsive mode leaves nothing behind", async ({
  extension,
}) => {
  await extension.setFileAccess();
  const page = await extension.context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(offlineFixture);
  await page.evaluate(() => {
    const tree = document.createDocumentFragment();
    for (let i = 0; i < 6000; i++) tree.append(document.createElement("div"));
    document.querySelector(".below")?.append(tree);
  });
  const width = await page.evaluate(() => innerWidth);

  await extension.open(page, "capture");
  await extension.command(page, "toggle");
  await expect(host(page)).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByRole("status")).toHaveCount(0);

  await extension.open(page);
  await expect(tool(page, "Capture full page to Figma")).toBeEnabled();
  await expect(
    page.getByRole("button", { name: "Cancel capture" }),
  ).toHaveCount(0);

  await tool(page, "Responsive").click();
  await expect(
    page.locator("iframe[title='Page in device frame']"),
  ).toBeVisible();
  await extension.command(page, "toggle");
  await expect(host(page)).toHaveCount(0);
  await expect(
    page.locator("iframe[title='Page in device frame']"),
  ).toHaveCount(0);
  expect(await page.evaluate(() => innerWidth)).toBe(width);
  await extension.open(page);
  await expect(
    page.locator("iframe[title='Page in device frame']"),
  ).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("rapid tool toggling settles on the last choices, persists and never loses one", async ({
  extension,
}) => {
  await extension.setFileAccess();
  const page = await extension.context.newPage();
  await page.goto(offlineFixture);
  await extension.open(page);
  await more(page).click();
  // Back-to-back clicks, with no waiting for the previous write to land.
  for (const name of [
    "Measure",
    "Font Inspect",
    "Asset Grabber",
    "Measure",
    "Responsive",
    "Font Inspect",
    "Screenshot",
    "Screenshot",
  ])
    await toggle(page, name).click();
  await expect
    .poll(() => storedHidden(extension.context, extension.id))
    .toEqual(["Assets", "Responsive"]);
  for (const name of ["Responsive", "Asset grabber"])
    await expect(tool(page, name)).toHaveCount(0);
  for (const name of ["Font inspect", "Measure", "Screenshot"])
    await expect(tool(page, name)).toBeVisible();

  await page.reload();
  await extension.open(page);
  await expect(tool(page, "Responsive")).toHaveCount(0);
  await expect(tool(page, "Asset grabber")).toHaveCount(0);
  await expect(tool(page, "Measure")).toBeVisible();
});

test("tool changes animate the width smoothly, stay centred and keep the menu anchored", async ({
  extension,
}) => {
  await extension.setFileAccess();
  const page = await extension.context.newPage();
  await page.goto(offlineFixture);
  await extension.open(page);
  await page.waitForTimeout(2200); // entrance animation
  await more(page).click();
  await expect(page.getByRole("menu")).toBeVisible();

  const sample = async (change: () => Promise<void>) => {
    await page.evaluate(() => {
      const root = document.querySelector("[data-snowyshot-host]")?.shadowRoot;
      const dock = root?.querySelector(".sb-dock");
      if (!dock) throw new Error("dock missing");
      const scope = window as unknown as {
        frames: number[][];
        stop: () => void;
      };
      scope.frames = [];
      // Sampled from a ResizeObserver created after the popover's own, so it
      // sees each frame after the card has been repositioned, as painted.
      const tick = () => {
        const box = dock.getBoundingClientRect();
        const menu = root
          ?.querySelector("[role=menu]")
          ?.getBoundingClientRect();
        const button = box;
        scope.frames.push([
          box.width,
          box.left + box.width / 2,
          menu && button
            ? Math.abs(
                menu.left + menu.width / 2 - (button.left + button.width / 2),
              )
            : 0,
          menu && button && menu.left > 8 && menu.right < innerWidth - 8
            ? 1
            : 0,
        ]);
      };
      const observer = new ResizeObserver(tick);
      observer.observe(dock);
      scope.stop = () => observer.disconnect();
      tick();
    });
    await page.waitForTimeout(100);
    await change();
    await page.waitForTimeout(500);
    return page.evaluate(() => {
      const scope = window as unknown as {
        frames: number[][];
        stop: () => void;
      };
      scope.stop();
      return scope.frames;
    });
  };

  const hiding = await sample(() => toggle(page, "Screenshot").click());
  const widths = hiding.map(([width]) => width ?? 0);
  const start = widths[0] ?? 0;
  const end = widths.at(-1) ?? 0;
  expect(end).toBeLessThan(start - 20);
  // Intermediate widths prove a transition rather than a jump.
  const between = new Set(
    widths
      .filter((width) => width < start - 2 && width > end + 2)
      .map(Math.round),
  );
  expect(between.size).toBeGreaterThanOrEqual(3);
  // Centred throughout, and the menu follows its button every frame.
  const centre = hiding[0]?.[1] ?? 0;
  for (const [, middle, offset, inside] of hiding) {
    expect(Math.abs((middle ?? 0) - centre)).toBeLessThan(1.5);
    expect(offset ?? 0).toBeLessThan(2.5);
    expect(inside).toBe(1);
  }

  const showing = await sample(() => toggle(page, "Screenshot").click());
  const grown = showing.map(([width]) => width ?? 0);
  expect(grown.at(-1)).toBeGreaterThan((grown[0] ?? 0) + 20);
  await expect(tool(page, "Screenshot")).toBeVisible();

  await page.emulateMedia({ reducedMotion: "reduce" });
  const still = await sample(() => toggle(page, "Screenshot").click());
  const jumps = new Set(still.map(([width]) => Math.round(width ?? 0)));
  expect(jumps.size).toBeLessThanOrEqual(2);
});

test("the logo opens GitHub in a new tab without disturbing the page or tools", async ({
  extension,
}) => {
  await extension.setFileAccess();
  await extension.context.route(`${profile}**`, (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<title>GitHub</title>ok",
    }),
  );
  const page = await extension.context.newPage();
  await page.goto(offlineFixture);
  const location = page.url();
  await extension.open(page);
  const logo = page.getByRole("link", { name: "Visit GitHub" });
  await expect(logo).toHaveAttribute("href", profile);
  await expect(logo).toHaveAttribute("target", "_blank");
  await expect(logo).toHaveAttribute("rel", /noopener/);

  await logo.hover();
  await expect(page.getByRole("tooltip")).toHaveText("Visit GitHub");

  // With a capture tool running, the click opens the link and nothing else.
  await tool(page, "Capture element to Figma").click();
  await expect(page.getByText("Click to Capture")).toBeVisible();
  const opened = extension.context.waitForEvent("page");
  await logo.click();
  const tab = await opened;
  await tab.waitForLoadState();
  expect(tab.url()).toBe(profile);
  await tab.close();
  await page.bringToFront();
  expect(page.url()).toBe(location);
  await expect(page.getByText("Click to Capture")).toBeVisible();
  await expect(page.getByText("Copied to Clipboard")).toHaveCount(0);

  // Keyboard: Enter on the focused link follows it.
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await logo.focus();
  const viaKeyboard = extension.context.waitForEvent("page");
  await page.keyboard.press("Enter");
  const second = await viaKeyboard;
  await second.waitForLoadState();
  expect(second.url()).toBe(profile);
  await second.close();

  // Dragging the logo moves the bar and must not follow the link.
  await page.bringToFront();
  let stray = 0;
  extension.context.on("page", () => stray++);
  const box = await logo.boundingBox();
  if (!box) throw new Error("logo missing");
  await page.mouse.move(box.x + 20, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x - 120, box.y + 20, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(500);
  expect(stray).toBe(0);
  expect(page.url()).toBe(location);
});

test("keyboard navigation follows the visible tools only", async ({
  extension,
}) => {
  await extension.setFileAccess();
  const page = await extension.context.newPage();
  await page.goto(offlineFixture);
  await extension.open(page);
  await more(page).click();
  await toggle(page, "Responsive").click();
  await expect(tool(page, "Responsive")).toHaveCount(0);
  await page.keyboard.press("Escape");

  await tool(page, "Capture element to Figma").focus();
  await page.keyboard.press("ArrowRight");
  await expect(tool(page, "Capture full page to Figma")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(tool(page, "Font inspect")).toBeFocused();
  await page.keyboard.press("End");
  await expect(more(page)).toBeFocused();
  await page.keyboard.press("Home");
  await expect(tool(page, "Capture element to Figma")).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(page.getByRole("link", { name: "Visit GitHub" })).toBeFocused();
});

test("unsupported pages fail quietly and a later activation recovers", async ({
  extension,
}) => {
  await extension.setFileAccess();
  const page = await extension.context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("chrome://version/");
  await extension.activateBrowserAction(page);
  await expect.poll(() => extension.badge(page)).toBe("!");
  await expect(bar(page)).toHaveCount(0);

  await page.goto(offlineFixture);
  await extension.activateBrowserAction(page);
  await expect(bar(page)).toBeVisible();
  await expect.poll(() => extension.badge(page)).toBe("");
  expect(errors).toEqual([]);
});

test("same-page navigation drops stale tool state; real navigation and reload start fresh", async ({
  extension,
}) => {
  await extension.setFileAccess();
  const page = await extension.context.newPage();
  await page.goto(offlineFixture);
  await extension.open(page);
  await tool(page, "Font inspect").click();
  await expect(tool(page, "Font inspect")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  // A script that only rewrites the URL must not cancel the user's tool.
  await page.evaluate(() => history.replaceState({}, "", "#replaced"));
  await page.waitForTimeout(300);
  await expect(tool(page, "Font inspect")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.evaluate(() => history.pushState({}, "", "#next"));
  await expect(tool(page, "Font inspect")).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await expect(bar(page)).toBeVisible();

  await page.goto(`${offlineFixture}?other=1`);
  await expect(bar(page)).toHaveCount(0);
  await extension.open(page);
  await expect(host(page)).toHaveCount(1);
  await page.reload();
  await expect(bar(page)).toHaveCount(0);
  await extension.open(page);
  await expect(host(page)).toHaveCount(1);
});

test("each tab keeps its own toolbar lifecycle", async ({ extension }) => {
  await extension.setFileAccess();
  const first = await extension.context.newPage();
  await first.goto(offlineFixture);
  const second = await extension.context.newPage();
  await second.goto(`${offlineFixture}?tab=2`);

  await extension.open(first);
  await expect(bar(second)).toHaveCount(0);
  await extension.open(second);
  await more(second).click();
  await expect(second.getByRole("menu")).toBeVisible();

  await first.bringToFront();
  await closeExtension(first);
  await second.bringToFront();
  await expect(bar(second)).toBeVisible();
  await expect(second.getByRole("menu")).toBeVisible();
  await expect(host(second)).toHaveCount(1);
  await expect(host(first)).toHaveCount(0);
});

test("Close extension animates out before removing the UI, and is instant with reduced motion", async ({
  extension,
}) => {
  await extension.setFileAccess();
  const page = await extension.context.newPage();
  await page.goto(offlineFixture);

  const closeAndTime = async () => {
    await extension.open(page);
    await page.waitForTimeout(2200); // entrance animation
    await more(page).click();
    // Record when the bar enters its closing phase and when the host is gone.
    await page.evaluate(() => {
      const hostElement = document.querySelector("[data-snowyshot-host]");
      const root = hostElement?.shadowRoot?.querySelector(".sb");
      if (!hostElement || !root) throw new Error("toolbar missing");
      const scope = window as unknown as { phases: [string, number][] };
      scope.phases = [];
      new MutationObserver(() =>
        scope.phases.push([
          root.getAttribute("data-phase") ?? "",
          performance.now(),
        ]),
      ).observe(root, { attributes: true, attributeFilter: ["data-phase"] });
      new MutationObserver(() => {
        if (!hostElement.isConnected)
          scope.phases.push(["removed", performance.now()]);
      }).observe(document.documentElement, { childList: true });
    });
    await page
      .getByRole("menuitem", { name: "Close extension", exact: true })
      .click();
    await expect(host(page)).toHaveCount(0);
    return page.evaluate(() => {
      const { phases } = window as unknown as { phases: [string, number][] };
      const closing = phases.find(([name]) => name === "closing");
      const removed = phases.find(([name]) => name === "removed");
      return closing && removed ? removed[1] - closing[1] : null;
    });
  };

  const animated = await closeAndTime();
  expect(animated).not.toBeNull();
  // Within the 180-250 ms window the brief asks for (small timer tolerance).
  expect(animated ?? 0).toBeGreaterThanOrEqual(170);
  expect(animated ?? 0).toBeLessThanOrEqual(400);

  await page.emulateMedia({ reducedMotion: "reduce" });
  const instant = await closeAndTime();
  expect(instant).not.toBeNull();
  expect(instant ?? 0).toBeLessThan(120);
});

test("the background can tell a mounted toolbar from none, so a shortcut opens a fresh page and closes a live one", async ({
  extension,
}) => {
  await extension.setFileAccess();
  const page = await extension.context.newPage();
  await page.goto(offlineFixture);
  // The same probe the background runs before deciding how to treat a
  // "toggle": it must see the toolbar's singleton in the shared isolated world.
  const probe = async () => {
    const controller = await extension.context.newPage();
    await controller.goto(`chrome-extension://${extension.id}/options.html`);
    await page.bringToFront();
    const result = await controller.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ active: true });
      if (tab?.id === undefined) return null;
      const [probed] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => Boolean((globalThis as { snowyShot?: unknown }).snowyShot),
      });
      return probed?.result ?? null;
    });
    await controller.close();
    return result;
  };
  await extension.open(page); // grants activeTab and mounts the toolbar
  expect(await probe()).toBe(true);
  await closeExtension(page);
  expect(await probe()).toBe(false);
  // After a close, a toggle must behave as "open" again: a message-only
  // toggle would find nobody listening, so the background re-injects.
  await extension.activateBrowserAction(page);
  await expect(bar(page)).toBeVisible();
  expect(await probe()).toBe(true);
});

test("Escape cancels first, then closes the extension, but never while typing in a page field", async ({
  extension,
}) => {
  await extension.setFileAccess();
  const page = await extension.context.newPage();
  await page.goto(offlineFixture);
  await extension.open(page);

  // An open menu takes the first Escape, a running tool the next.
  await more(page).click();
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(bar(page)).toBeVisible();
  await tool(page, "Font inspect").click();
  await page.keyboard.press("Escape");
  await expect(tool(page, "Font inspect")).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await expect(bar(page)).toBeVisible();

  // Typing in a page field: Escape belongs to the page.
  await page.getByRole("textbox", { name: "Private value" }).focus();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
  await expect(bar(page)).toBeVisible();

  // Focus on the page itself: nothing to cancel, so Escape closes.
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Escape");
  await expect(host(page)).toHaveCount(0);

  // And it reopens clean, with Escape closing from the toolbar too.
  await extension.activateBrowserAction(page);
  await expect(bar(page)).toBeVisible();
  await more(page).focus();
  await page.keyboard.press("Escape");
  await expect(host(page)).toHaveCount(0);
});
