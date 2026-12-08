import {
  chromium,
  expect,
  test as base,
  type Browser,
  type FrameLocator,
  type Page,
} from "@playwright/test";
import { createServer, type Server } from "node:http";
import { createReadStream, existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { zipSync, strToU8 } from "fflate";
import type { AddressInfo } from "node:net";

const harness = resolve("test-results/figma-harness");
const plugin = resolve("apps/figma-plugin/dist");
export const fixture = (name: string) =>
  resolve("tests/figma-plugin/fixtures", name);

const types: Record<string, string> = {
  ".js": "text/javascript",
  ".html": "text/html",
  ".css": "text/css",
  ".ttf": "font/ttf",
};

function listen(server: Server) {
  return new Promise<number>((done) =>
    server.listen(0, "127.0.0.1", () =>
      done((server.address() as AddressInfo).port),
    ),
  );
}

export interface Plugin {
  page: Page;
  ui: FrameLocator;
  /** Requests that reached the canary server (should always stay empty). */
  canaryHits: string[];
  /** Any network request the browser attempted outside the local harness. */
  outbound: string[];
  canaryPort: number;
  consoleErrors: string[];
  start(options?: unknown): Promise<void>;
  importFile(
    file: string | { name: string; mimeType: string; buffer: Buffer },
  ): Promise<void>;
  tree(): Promise<TreeNode>;
  log(): Promise<string[]>;
}

export interface TreeNode {
  id: string;
  type: string;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  props: Record<string, unknown>;
  opacity?: number;
  visible?: boolean;
  fills?: { type: string }[];
  strokes?: { type: string }[];
  effects?: { type: string }[];
  children?: TreeNode[];
}

export const walk = (node: TreeNode, visit: (n: TreeNode) => void) => {
  visit(node);
  node.children?.forEach((child) => walk(child, visit));
};

export const test = base.extend<{ plugin: Plugin }>({
  plugin: async ({}, use) => {
    const canaryHits: string[] = [];
    const canary = createServer((req, res) => {
      canaryHits.push(`${req.method} ${req.url}`);
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("canary");
    });
    const canaryPort = await listen(canary);
    const files = createServer((req, res) => {
      const url = decodeURIComponent((req.url ?? "/").split("?")[0] ?? "/");
      const file = url.startsWith("/plugin/")
        ? join(plugin, url.slice(8))
        : join(harness, url === "/" ? "index.html" : url);
      if (
        (!file.startsWith(harness) && !file.startsWith(plugin)) ||
        !existsSync(file)
      ) {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, {
        "content-type": types[extname(file)] ?? "application/octet-stream",
      });
      createReadStream(file).pipe(res);
    });
    const port = await listen(files);
    const browser: Browser = await chromium.launch({
      ...(process.env.SNOWY_BROWSER
        ? { executablePath: process.env.SNOWY_BROWSER }
        : { channel: "chromium" }),
      args: process.env.SNOWY_NO_SANDBOX === "1" ? ["--no-sandbox"] : [],
    });
    const context = await browser.newContext({
      viewport: { width: 900, height: 700 },
      acceptDownloads: true,
    });
    const page = await context.newPage();
    const outbound: string[] = [];
    const consoleErrors: string[] = [];
    context.on("request", (request) => {
      const url = request.url();
      if (/^(data|blob|about):/.test(url)) return;
      if (url.startsWith(`http://localhost:${port}/`)) return;
      outbound.push(url);
    });
    page.on("pageerror", (error) => consoleErrors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text());
    });
    const ui = page.frameLocator("#plugin-ui");
    const api: Plugin = {
      page,
      ui,
      canaryHits,
      outbound,
      canaryPort,
      consoleErrors,
      async start(options) {
        await page.goto(`http://localhost:${port}/host.html`);
        await page.waitForFunction(() => Boolean(window.host));
        await page.evaluate((o) => window.host.start(o as never), options);
        await expect(ui.getByText("Drop your HTML file")).toBeVisible();
      },
      async importFile(file) {
        await ui.locator("input[type=file]").setInputFiles(file);
      },
      tree: () => page.evaluate(() => window.host.dump() as never),
      log: () => page.evaluate(() => window.host.log()),
    };
    try {
      await use(api);
    } finally {
      await browser.close();
      canary.close();
      files.close();
    }
  },
});

export { expect };

/** Builds a ZIP in memory from `{ path: text | bytes }`. */
export function makeZip(entries: Record<string, string | Uint8Array>) {
  const data: Record<string, Uint8Array> = {};
  for (const [path, value] of Object.entries(entries))
    data[path] = typeof value === "string" ? strToU8(value) : value;
  return Buffer.from(zipSync(data));
}

export const readFixture = (name: string) => readFile(fixture(name), "utf8");
export const done = (ui: FrameLocator) =>
  ui.getByRole("heading", {
    name: /Added to the canvas|Added, but it may be incomplete/,
  });

/** The visible activity line of the processing screen (not its screen-reader twin). */
export const activity = (ui: FrameLocator, label: string) =>
  ui.locator("p").filter({ hasText: new RegExp(`^${label}$`) });
