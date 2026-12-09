import { createServer } from "node:http";
import { once } from "node:events";
import { readFile, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { PNG } from "pngjs";
import { importCapture } from "../../packages/snowy-engine/src/archive";
import { inspectClipboard } from "../../packages/snowy-engine/src/clipboard";
import { expect, test } from "./firefox-fixture";

const fixtureFolder = resolve("tests/fixtures/offline");
const localPage = pathToFileURL(join(fixtureFolder, "index.html")).href;

test("the Firefox release captures a local page offline and uses selected folder assets", async ({
  firefox,
}) => {
  const page = await firefox.newTab(localPage);
  await firefox.action(page);
  await expect
    .poll(() =>
      firefox.evaluate<string>(
        firefox.chrome,
        `(() => {
      const { ExtensionParent } = ChromeUtils.importESModule("resource://gre/modules/ExtensionParent.sys.mjs");
      const extension = ExtensionParent.GlobalManager.getExtension(${JSON.stringify(firefox.addonId)});
      return ExtensionParent.apiManager.global.browserActionFor(extension)
        .action.getContextData(gBrowser.selectedTab).badgeText;
    })()`,
      ),
    )
    .toBe("!");
  expect(await firefox.toolbarText(page)).toBeNull();
  await firefox.allowLocalFiles();
  await firefox.evaluate(firefox.chrome, "Services.io.offline = true");
  await firefox.go(page, localPage);
  expect(
    await firefox.evaluate(
      page,
      "document.querySelector('#rendered').textContent",
    ),
  ).toBe("Rendered with local JavaScript");
  await firefox.action(page);
  await expect.poll(() => firefox.toolbarText(page)).toContain("More tools");
  await firefox.click(page, "Capture full page to Figma");
  await expect
    .poll(() => firefox.toolbarText(page))
    .toContain("Copied to Figma");

  const openFolder = async () => {
    await firefox.click(page, "More tools");
    await firefox.click(page, "Choose page folder");
    return (await firefox.findTab("/local-folder.html?")).context;
  };
  const cancelled = await openFolder();
  await firefox.click(cancelled, "Cancel", false);
  await expect
    .poll(async () =>
      (await firefox.contexts()).some(({ context }) => context === cancelled),
    )
    .toBe(false);

  const picker = await openFolder();
  await expect
    .poll(() =>
      firefox.evaluate(
        picker,
        `(() => {
        const input = document.querySelector("input");
        const status = document.querySelector("#status")?.textContent;
        return input?.type === "file" && !input.disabled
          ? "ready"
          : status || document.readyState;
      })()`,
      ),
    )
    .toBe("ready");
  const names = [
    "fixture.css",
    "landscape.png",
    "local.svg",
    "NotoSansBengali-Regular.ttf",
  ];
  const {
    nodes: [input],
  } = await firefox.send<{ nodes: { sharedId: string }[] }>(
    "browsingContext.locateNodes",
    { context: picker, locator: { type: "css", value: "input" } },
  );
  await firefox.send("input.setFiles", {
    context: picker,
    element: { sharedId: input.sharedId },
    files: names.map((name) => join(fixtureFolder, name)),
  });
  // BiDi selects individual files. A directory selection supplies these paths.
  await firefox.evaluate(
    picker,
    `(() => {
    for (const file of document.querySelector("input").files)
      Object.defineProperty(file, "webkitRelativePath", {value: "offline/" + file.name});
  })()`,
  );
  await firefox.click(picker, "Use folder", false);
  await expect
    .poll(async () =>
      (await firefox.contexts()).some(({ context }) => context === picker)
        ? await firefox
            .evaluate<string>(
              picker,
              "document.querySelector('#status')?.textContent",
            )
            .catch(() => "")
        : "closed",
    )
    .toBe("closed");
  await expect
    .poll(() => firefox.toolbarText(page))
    .toContain("Page folder ready");

  await firefox.click(page, "Capture full page to Figma");
  await expect
    .poll(() => firefox.toolbarText(page))
    .toContain("Copied to Figma");
  expect(await firefox.clipboardHtml()).toContain("data-buffer");
  await firefox.click(page, "More tools");
  await firefox.click(page, "Last capture details");
  await firefox.click(page, "Save");
  // Firefox can create the destination filename before writing the ZIP.
  await expect(async () => {
    const archive = (await readdir(firefox.downloads)).find((name) =>
      name.endsWith(".snowyshot"),
    );
    if (!archive) throw new Error("Waiting for the capture download.");
    const capture = await importCapture(
      new Blob([
        new Uint8Array(await readFile(join(firefox.downloads, archive))),
      ]),
    );
    expect(capture.scene.frames[0]?.name).toBe(
      "Offline design fixture (SnowyShot — Local file)",
    );
    const content = JSON.stringify(inspectClipboard(capture.bytes).nodeChanges);
    expect(content).toContain("Rendered with local JavaScript");
    expect(content).toContain("বাংলা নকশা পরীক্ষা");
    expect(content).toContain("IMAGE");
    expect(content).not.toContain("fixture-secret");
    expect(capture.scene.fonts).toContainEqual(
      expect.objectContaining({
        family: "Noto Sans Bengali",
        resolution: "page",
      }),
    );
  }).toPass({ timeout: 10_000 });

  await firefox.go(page, localPage);
  expect(await firefox.toolbarText(page)).toBeNull();
  await firefox.action(page);
  await expect.poll(() => firefox.toolbarText(page)).toContain("More tools");
  await firefox.click(page, "Responsive");
  await expect
    .poll(() =>
      firefox.evaluate<number | null>(
        page,
        'document.querySelector("[data-snowyshot-host]").shadowRoot.querySelector("iframe")?.contentDocument?.body?.childElementCount',
      ),
    )
    .toBeGreaterThan(0);
  await firefox.click(page, "Capture whole frame");
  await expect
    .poll(() => firefox.toolbarText(page))
    .toContain("Copied to Figma");
});

test("the Firefox release activates on a site and captures the viewport, full page and a region", async ({
  firefox,
}) => {
  const server = createServer((_, response) => {
    response.setHeader("Content-Type", "text/html; charset=utf-8");
    response.end(`<!doctype html><title>Firefox capture</title><style>
      body { margin: 0; background: #234567; min-height: 1600px; }
      input { position: absolute; top: 300px; left: 25px; width: 180px;
        height: 40px; background: #ff0000; }
      main { position: absolute; top: 390px; left: 100px; background: #28bd89;
        width: 90px; height: 80px; }
    </style><input value="Private field"><main aria-label="Green sample"></main>`);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Fixture server unavailable.");
  try {
    const url = `http://127.0.0.1:${address.port}/`;
    const page = await firefox.newTab(url);
    await firefox.action(page);
    await expect.poll(() => firefox.toolbarText(page)).toContain("More tools");
    const readScreenshot = async () => {
      const shot = (await firefox.findTab("/screenshot.html?")).context;
      await expect
        .poll(() =>
          firefox.evaluate<boolean>(
            shot,
            "!!document.querySelector('main img')?.naturalWidth",
          ),
        )
        .toBe(true);
      const data = await firefox.evaluate<string>(
        shot,
        `(async () => {
        const bytes = new Uint8Array(await (await fetch(document.querySelector("main img").src)).arrayBuffer());
        const pieces = [];
        for (let offset = 0; offset < bytes.length; offset += 8192)
          pieces.push(String.fromCharCode(...bytes.subarray(offset, offset + 8192)));
        return btoa(pieces.join(""));
      })()`,
      );
      await firefox.send("browsingContext.close", { context: shot });
      return PNG.sync.read(Buffer.from(data, "base64"));
    };
    const pixel = (png: PNG, x: number, y: number) => [
      ...png.data.subarray(
        (y * png.width + x) * 4,
        (y * png.width + x) * 4 + 3,
      ),
    ];
    await firefox.click(page, "Screenshot");
    const visible = await readScreenshot();
    expect(visible.height).toBeLessThan(1600);
    expect(pixel(visible, 60, 315)).toEqual([35, 69, 103]);

    const menu = async (label: string) => {
      await firefox.click(page, "More tools");
      await firefox.click(page, "Screenshot options");
      await firefox.click(page, label);
    };
    await menu("Full page");
    const full = await readScreenshot();
    expect(full.height).toBe(1600);
    expect(pixel(full, 60, 315)).toEqual([35, 69, 103]);

    await firefox.evaluate(page, "scrollTo(0, 250)");
    await menu("Select area");
    await firefox.pointer(page, { x: 160, y: 190 }, { x: 110, y: 150 });
    const area = await readScreenshot();
    expect([area.width, area.height]).toEqual([50, 40]);
    expect(pixel(area, 20, 20)).toEqual([40, 189, 137]);

    await firefox.send("browsingContext.setViewport", {
      context: page,
      devicePixelRatio: 2,
    });
    expect(await firefox.evaluate(page, "devicePixelRatio")).toBe(2);
    await menu("Select element");
    await firefox.pointer(page, { x: 140, y: 180 });
    const element = await readScreenshot();
    expect([element.width, element.height]).toEqual([180, 160]);
    expect(pixel(element, 20, 20)).toEqual([40, 189, 137]);

    await firefox.click(page, "More tools");
    await firefox.click(page, "Close extension");
    await expect.poll(() => firefox.toolbarText(page)).toBeNull();
    await firefox.action(page);
    await expect.poll(() => firefox.toolbarText(page)).toContain("More tools");
    await firefox.click(page, "Screenshot");
    await firefox.go(page, `${url}?navigated`);
    expect(await firefox.toolbarText(page)).toBeNull();
    expect(
      (await firefox.contexts()).filter(({ url }) =>
        url.includes("/screenshot.html?"),
      ),
    ).toHaveLength(0);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
