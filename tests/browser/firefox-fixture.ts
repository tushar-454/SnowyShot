import { expect, test as base } from "@playwright/test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import manifest from "../../package.json" with { type: "json" };

type Context = { context: string; url: string };
type Reply =
  | { id: number; type: "success"; result: unknown }
  | { id: number; type: "error"; error: string; message: string };

class Firefox {
  private next = 0;
  readonly addonId = "snowyshot@tushar-454.github.io";
  chrome = "";

  constructor(
    private socket: WebSocket,
    readonly downloads: string,
  ) {}

  send<T = unknown>(method: string, params: object = {}): Promise<T> {
    const id = ++this.next;
    return new Promise((resolve, reject) => {
      const done = () => {
        clearTimeout(timeout);
        this.socket.removeEventListener("message", receive);
        this.socket.removeEventListener("close", closed);
      };
      const closed = () => {
        done();
        reject(new Error(`Firefox closed during ${method}.`));
      };
      const receive = ({ data }: MessageEvent<string>) => {
        const reply = JSON.parse(data) as Reply;
        if (reply.id !== id) return;
        done();
        if (reply.type === "error")
          reject(new Error(`${method}: ${reply.error}: ${reply.message}`));
        else resolve(reply.result as T);
      };
      const timeout = setTimeout(() => {
        done();
        reject(new Error(`Firefox timed out during ${method}.`));
      }, 20_000);
      this.socket.addEventListener("message", receive);
      this.socket.addEventListener("close", closed);
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate<T>(context: string, expression: string): Promise<T> {
    const result = await this.send<{
      type: "success" | "exception";
      result?: { type: string; value?: string };
      exceptionDetails?: { text: string };
    }>("script.evaluate", {
      target: { context },
      expression: `(async () => JSON.stringify((await (${expression})) ?? null))()`,
      awaitPromise: true,
    });
    if (result.type === "exception" || result.result?.value === undefined)
      throw new Error(
        result.exceptionDetails?.text ?? "Firefox returned no value.",
      );
    return JSON.parse(result.result.value) as T;
  }

  async contexts() {
    return (await this.send<{ contexts: Context[] }>("browsingContext.getTree"))
      .contexts;
  }

  async findTab(path: string) {
    let tab: Context | undefined;
    await expect
      .poll(async () => {
        tab = (await this.contexts()).find(({ url }) => url.includes(path));
        return tab?.url;
      })
      .toBeTruthy();
    return tab!;
  }

  async go(context: string, url: string) {
    await this.send("browsingContext.navigate", {
      context,
      url,
      wait: "complete",
    });
  }

  async newTab(url: string) {
    const { context } = await this.send<Context>("browsingContext.create", {
      type: "tab",
    });
    await this.go(context, url);
    return context;
  }

  async action(context: string) {
    await this.send("browsingContext.activate", { context });
    await this.evaluate(
      this.chrome,
      `(() => {
        const { ExtensionParent } = ChromeUtils.importESModule("resource://gre/modules/ExtensionParent.sys.mjs");
        const extension = ExtensionParent.GlobalManager.getExtension(${JSON.stringify(this.addonId)});
        ExtensionParent.apiManager.global.browserActionFor(extension).triggerAction(window);
      })()`,
    );
  }

  async allowLocalFiles() {
    await this.evaluate(
      this.chrome,
      `(async () => {
        const id = ${JSON.stringify(this.addonId)};
        const { ExtensionParent } = ChromeUtils.importESModule("resource://gre/modules/ExtensionParent.sys.mjs");
        const { ExtensionPermissions } = ChromeUtils.importESModule("resource://gre/modules/ExtensionPermissions.sys.mjs");
        await ExtensionPermissions.add(id, { permissions: ["internal:fileSchemeAllowed"], origins: [] },
          ExtensionParent.GlobalManager.getExtension(id));
      })()`,
    );
  }

  async toolbarText(context: string) {
    return this.evaluate<string | null>(
      context,
      `(() => {
        const root = document.querySelector("[data-snowyshot-host]")?.shadowRoot;
        return root && [root.textContent,
          ...Array.from(root.querySelectorAll("[aria-label]"), (element) => element.getAttribute("aria-label"))
        ].join(" ");
      })()`,
    );
  }

  async click(context: string, label: string, inToolbar = true) {
    const root = inToolbar
      ? 'document.querySelector("[data-snowyshot-host]")?.shadowRoot'
      : "document";
    let point: { x: number; y: number } | null = null;
    await expect
      .poll(
        async () => {
          point = await this.evaluate<typeof point>(
            context,
            `(async () => {
        const label = ${JSON.stringify(label)};
        const root = ${root};
        const buttons = root?.querySelectorAll("button");
        const button = [...(buttons ?? [])].find((node) =>
          [node.getAttribute("aria-label"), node.textContent.trim()].includes(label) &&
          !node.disabled && node.getClientRects().length);
        if (!button) return null;
        button.scrollIntoView({ block: "nearest" });
        const rect = button.getBoundingClientRect();
        const x = Math.round(rect.x + rect.width / 2);
        const y = Math.round(rect.y + rect.height / 2);
        await new Promise(requestAnimationFrame);
        const hit = root.elementFromPoint(x, y);
        return button.contains(hit) ? { x, y } : null;
      })()`,
          );
          if (point) return label;
          return inToolbar ? ((await this.toolbarText(context)) ?? "") : "";
        },
        { message: `Clickable Firefox button ${label}` },
      )
      .toBe(label);
    await this.pointer(context, point!);
  }

  async pointer(context: string, to: { x: number; y: number }, from = to) {
    await this.send("input.performActions", {
      context,
      actions: [
        {
          id: "mouse",
          type: "pointer",
          parameters: { pointerType: "mouse" },
          actions: [
            { type: "pointerMove", ...from },
            { type: "pointerDown", button: 0 },
            ...(from === to
              ? []
              : [{ type: "pointerMove", ...to, duration: 100 }]),
            { type: "pointerUp", button: 0 },
          ],
        },
      ],
    });
  }

  async clipboardHtml() {
    return this.evaluate<string>(
      this.chrome,
      `(() => {
        const transferable = Cc["@mozilla.org/widget/transferable;1"].createInstance(Ci.nsITransferable);
        transferable.init(null);
        transferable.addDataFlavor("text/html");
        Services.clipboard.getData(transferable, Ci.nsIClipboard.kGlobalClipboard);
        const data = {};
        transferable.getTransferData("text/html", data);
        return data.value.QueryInterface(Ci.nsISupportsString).data;
      })()`,
    );
  }
}

export const test = base.extend<{ firefox: Firefox }>({
  firefox: async ({}, use) => {
    const profile = await mkdtemp(join(tmpdir(), "snowyshot-firefox-"));
    const downloads = join(profile, "downloads");
    const prefs = {
      "browser.download.dir": downloads,
      "browser.download.folderList": 2,
      "browser.download.useDownloadDir": true,
      "browser.shell.checkDefaultBrowser": false,
      "browser.startup.homepage_override.mstone": "ignore",
      "extensions.webextensions.fileSchemeAccess.requireOptIn": true,
    };
    await mkdir(downloads);
    await writeFile(
      join(profile, "user.js"),
      Object.entries(prefs)
        .map(
          ([key, value]) =>
            `user_pref(${JSON.stringify(key)}, ${JSON.stringify(value)});`,
        )
        .join("\n"),
    );
    const browser = spawn(
      process.env.SNOWY_FIREFOX || "firefox",
      [
        "--headless",
        "--no-remote",
        "--profile",
        profile,
        "--remote-debugging-port",
        "0",
        "about:blank",
      ],
      {
        env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: "1" },
        stdio: ["ignore", "ignore", "pipe"],
      },
    );
    const closed = once(browser, "close");
    let socket: WebSocket | undefined;
    try {
      const address = await new Promise<string>((resolve, reject) => {
        let output = "";
        const timeout = setTimeout(
          () => reject(new Error(output || "Firefox did not start.")),
          15_000,
        );
        void closed.then(
          () => {
            clearTimeout(timeout);
            reject(new Error(output || "Firefox exited before BiDi started."));
          },
          (error: unknown) => {
            clearTimeout(timeout);
            reject(error);
          },
        );
        browser.stderr.on("data", (chunk: Buffer) => {
          output = (output + chunk.toString()).slice(-4000);
          const url = output.match(
            /WebDriver BiDi listening on (ws:\/\/127\.0\.0\.1:\d+)/,
          )?.[1];
          if (url) {
            clearTimeout(timeout);
            resolve(url);
          }
        });
      });
      socket = new WebSocket(`${address}/session`);
      await once(socket, "open");
      const firefox = new Firefox(socket, downloads);
      const { capabilities } = await firefox.send<{
        capabilities: { browserVersion: string };
      }>("session.new", {
        capabilities: { alwaysMatch: { browserName: "firefox" } },
      });
      console.log(
        `Testing packaged SnowyShot in Firefox ${capabilities.browserVersion}`,
      );
      const { extension } = await firefox.send<{ extension: string }>(
        "webExtension.install",
        {
          extensionData: {
            type: "archivePath",
            path: resolve(
              process.env.SNOWY_FIREFOX_ZIP ||
                `apps/extension/.output/snowyshot-${manifest.version}-firefox.zip`,
            ),
          },
        },
      );
      expect(extension).toBe(firefox.addonId);
      const { contexts } = await firefox.send<{ contexts: Context[] }>(
        "browsingContext.getTree",
        { "moz:scope": "chrome" },
      );
      firefox.chrome = contexts.find(({ url }) =>
        url.endsWith("/browser.xhtml"),
      )!.context;
      await use(firefox);
    } finally {
      socket?.close();
      browser.kill();
      await closed.catch(() => {});
      await rm(profile, { recursive: true, force: true });
    }
  },
});
export { expect };
