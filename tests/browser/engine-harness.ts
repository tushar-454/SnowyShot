import {
  chromium,
  type Browser,
  type BrowserContext,
  type Page,
} from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createServer, type Server } from "node:http";
import { createReadStream, existsSync } from "node:fs";
import { extname, join, normalize, resolve } from "node:path";
import type { AddressInfo } from "node:net";
import { fromBase64 } from "../../packages/snowy-engine/src/bytes";
import { inspectClipboard } from "../../packages/snowy-engine/src/clipboard";
import type { HarnessOptions, HarnessResult } from "./harness/entry";

const types: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css",
  ".js": "text/javascript",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
  ".json": "application/json",
};

const fixtureRoot = resolve("tests/fixtures");
const fontRoot = resolve("apps/extension/public/fonts");
const bundle = resolve("test-results/engine-harness/harness.js");

/** Builds the real engine into a browser bundle. Cheap; run once per worker. */
export function buildHarness() {
  if (process.env.SNOWY_SKIP_BUILD === "1" && existsSync(bundle)) return;
  execFileSync(
    "pnpm",
    [
      "exec",
      "vite",
      "build",
      "--config",
      "tests/browser/harness/vite.config.ts",
    ],
    { stdio: "inherit" },
  );
}

/** Serves tests/fixtures, the bundled fonts and the harness script. */
export async function serve(root = fixtureRoot) {
  const requests: string[] = [];
  const server: Server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    requests.push(url.pathname);
    let file: string | undefined;
    if (url.pathname === "/__harness.js") file = bundle;
    else if (url.pathname.startsWith("/__fonts/"))
      file = join(
        fontRoot,
        normalize(url.pathname.slice(9)).replace(/^(\.\.[/\\])+/, ""),
      );
    else
      file = join(
        root,
        normalize(decodeURIComponent(url.pathname)).replace(
          /^(\.\.[/\\])+/,
          "",
        ),
      );
    if (
      !file.startsWith(root) &&
      !file.startsWith(fontRoot) &&
      file !== bundle
    ) {
      response.writeHead(403).end();
      return;
    }
    if (!existsSync(file) || file.endsWith("/")) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, {
      "content-type": types[extname(file)] ?? "application/octet-stream",
      "cache-control": "max-age=600",
    });
    createReadStream(file).pipe(response);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const port = (server.address() as AddressInfo).port;
  return {
    port,
    requests,
    origin: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((done) => {
        server.closeAllConnections();
        server.close(() => done());
      }),
  };
}

export async function launch(): Promise<{
  browser: Browser;
  context: BrowserContext;
}> {
  const executablePath = process.env.SNOWY_BROWSER;
  const browser = await chromium.launch({
    ...(executablePath ? { executablePath } : { channel: "chromium" }),
    headless: process.env.SNOWY_HEADED !== "1",
  });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
  });
  return { browser, context };
}

/** Records closed shadow roots so the engine can reach them like an extension can. */
export async function recordClosedShadowRoots(context: BrowserContext) {
  await context.addInitScript(() => {
    const roots = new WeakMap<Element, ShadowRoot>();
    const attach = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function (init) {
      const root = attach.call(this, init);
      roots.set(this, root);
      return root;
    };
    (window as unknown as { __closedRoots: typeof roots }).__closedRoots =
      roots;
  });
}

export async function openPage(
  context: BrowserContext,
  url: string,
): Promise<Page> {
  const page = await context.newPage();
  await page.goto(url, { waitUntil: "load" });
  await page.addScriptTag({ url: "/__harness.js" });
  return page;
}

export async function runEngine(page: Page, options: HarnessOptions = {}) {
  const result = await page.evaluate((opts) => window.snowy.run(opts), options);
  const bytes = fromBase64(result.base64);
  return {
    ...(result as Omit<HarnessResult, "base64">),
    bytes,
    document: inspectClipboard(bytes),
  };
}
