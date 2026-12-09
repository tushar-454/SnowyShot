import { encodeFigmaData } from "@figit/fig-kiwi";
import { describe, expect, it } from "vitest";
import { exportCapture } from "../../../packages/snowy-engine/src/archive";
import type { Capture } from "../../../packages/snowy-engine/src/scene";
import { readSnowyShotArchive } from "../../../apps/figma-plugin/src/inputs/snowyshot-archive";
import { ImportSession } from "../../../apps/figma-plugin/src/main/import-job";
import type { MainMessage } from "../../../apps/figma-plugin/src/shared/messages";
import { createMockFigma, dump } from "../mocks/figma";
import { options } from "../helpers";

const guid = (localID: number) => ({ sessionID: 0, localID });
const white = { r: 1, g: 1, b: 1, a: 1 };

function capture(text = "বাংলা নকশা"): Capture {
  const nodes = [
    { guid: guid(0), type: "DOCUMENT" },
    {
      guid: guid(1),
      type: "CANVAS",
      parentIndex: { guid: guid(0), position: "a" },
    },
    {
      guid: guid(2),
      type: "FRAME",
      name: "Imported frame",
      parentIndex: { guid: guid(1), position: "a" },
      size: { x: 320, y: 200 },
      transform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 },
      fillPaints: [
        {
          type: "SOLID",
          color: white,
          opacity: 1,
          visible: true,
          blendMode: "NORMAL",
        },
      ],
      frameMaskDisabled: false,
    },
    {
      guid: guid(3),
      type: "TEXT",
      name: text,
      parentIndex: { guid: guid(2), position: "a" },
      size: { x: 120, y: 24 },
      transform: { m00: 1, m01: 0, m02: 16, m10: 0, m11: 1, m12: 16 },
      fontSize: 16,
      fontName: { family: "Inter", style: "Regular", postscript: "" },
      textData: { characters: text },
      fillPaints: [
        {
          type: "SOLID",
          color: { r: 0, g: 0, b: 0, a: 1 },
          opacity: 1,
          visible: true,
          blendMode: "NORMAL",
        },
      ],
    },
  ];
  const { figBytes } = encodeFigmaData({
    type: "NODE_CHANGES",
    nodeChanges: nodes,
  } as never);
  return {
    bytes: new Uint8Array(figBytes),
    scene: {
      title: "Archive page",
      created: "2026-12-08T00:00:00.000Z",
      frames: [{ x: 0, y: 0, width: 320, height: 200, name: "Imported frame" }],
      fonts: [],
      warnings: ["Captured with a note"],
      counts: { elements: 2, layers: nodes.length, assets: 0, assetBytes: 0 },
      durationMs: 5,
    },
  };
}

const fileOf = async (c: Capture, name = "page.snowyshot") =>
  new File([await exportCapture(c)], name);

describe(".snowyshot archives", () => {
  it("converts a stored capture directly to the native scene (no HTML, no clipboard)", async () => {
    const { bundle, title, warnings } = await readSnowyShotArchive(
      await fileOf(capture()),
    );
    expect(title).toBe("Archive page");
    expect(warnings).toEqual(["Captured with a note"]);
    expect(bundle.scene.roots).toHaveLength(1);
    const text = bundle.nodes.find((n) => n.type === "TEXT");
    expect(text && "characters" in text && text.characters).toBe("বাংলা নকশা");
    expect(bundle.nodes.find((n) => n.type === "FRAME")).toMatchObject({
      width: 320,
      height: 200,
    });
  });

  it("imports the archive through the same session path as HTML", async () => {
    const characters = "Sheet-pan sausage &\npeppers";
    const { bundle } = await readSnowyShotArchive(
      await fileOf(capture(characters)),
    );
    const figma = createMockFigma();
    const sent: MainMessage[] = [];
    const session = new ImportSession(figma.api as unknown as PluginAPI, (m) =>
      sent.push(m),
    );
    const job = "job-12345678";
    session.begin({
      type: "import.begin",
      job,
      scene: bundle.scene,
      options,
    } as never);
    session.nodes({
      type: "import.nodes",
      job,
      offset: 0,
      nodes: bundle.nodes,
    } as never);
    await session.commit(job);
    expect(sent.at(-1)?.type).toBe("import.done");
    expect(dump(figma.page)).toMatchObject({
      children: [
        {
          children: [
            {
              type: "TEXT",
              w: 120,
              props: { characters, textAutoResize: "HEIGHT" },
            },
          ],
        },
      ],
    });
  });

  it("rejects files that are not archives", async () => {
    await expect(
      readSnowyShotArchive(new File([new Uint8Array(64)], "x.snowyshot")),
    ).rejects.toThrow(/not a valid SnowyShot archive|unsupported/i);
    await expect(
      readSnowyShotArchive(new File(["{}"], "x.snowyshot")),
    ).rejects.toThrow();
  });

  it("rejects a tampered archive", async () => {
    const good = new Uint8Array(await (await fileOf(capture())).arrayBuffer());
    good[Math.floor(good.length / 2)] ^= 0xff;
    await expect(
      readSnowyShotArchive(new File([good], "x.snowyshot")),
    ).rejects.toThrow();
  });
});
