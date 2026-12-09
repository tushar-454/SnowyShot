import { describe, expect, it } from "vitest";
import {
  toNativeScene,
  type KiwiDocument,
} from "../../../packages/snowy-engine/src/native";
import { ImportSession } from "../../../apps/figma-plugin/src/main/import-job";
import type { MainMessage } from "../../../apps/figma-plugin/src/shared/messages";
import { createMockFigma, dump } from "../mocks/figma";
import { options } from "../helpers";

/**
 * The engine shortens `text-overflow: ellipsis` and `-webkit-line-clamp` text
 * the way the browser did (`textTruncation: "ENDING"`, plus `maxLines` for a
 * clamp) and keeps the box at the container width. The extension hands that to
 * Figma through the clipboard; the plugin must carry it through the native scene
 * or the full string spills out of its card.
 */
interface Dumped {
  name: string;
  w: number;
  props: Record<string, unknown>;
  children?: Dumped[];
}

const guid = (localID: number) => ({ sessionID: 0, localID });
const matrix = (x: number, y: number) => ({
  m00: 1,
  m01: 0,
  m02: x,
  m10: 0,
  m11: 1,
  m12: y,
});
const black = {
  type: "SOLID",
  color: { r: 0, g: 0, b: 0, a: 1 },
  opacity: 1,
  visible: true,
  blendMode: "NORMAL",
};

function text(
  id: number,
  characters: string,
  size: { x: number; y: number },
  extra: Record<string, unknown> = {},
) {
  return {
    guid: guid(id),
    type: "TEXT",
    name: characters,
    parentIndex: { guid: guid(2), position: String.fromCharCode(96 + id) },
    size,
    transform: matrix(10, id * 40),
    fontSize: 14,
    fontName: { family: "Inter", style: "Regular" },
    lineHeight: { value: 16.5, units: "PIXELS" },
    textData: { characters },
    fillPaints: [black],
    ...extra,
  };
}

const document = (...children: ReturnType<typeof text>[]) =>
  ({
    blobs: [],
    nodeChanges: [
      { guid: guid(0), type: "DOCUMENT" },
      { guid: guid(1), type: "CANVAS", parentIndex: { guid: guid(0) } },
      {
        guid: guid(2),
        type: "FRAME",
        name: "Card",
        parentIndex: { guid: guid(1), position: "a" },
        size: { x: 228, y: 300 },
        transform: matrix(0, 0),
        frameMaskDisabled: false,
      },
      ...children,
    ],
  }) as unknown as KiwiDocument;

const ellipsis = "For Sausage & peppers, Fajita bowls and more";
const clamp = "A long description that the page limits to two lines of copy.";

const kiwi = () =>
  document(
    text(3, ellipsis, { x: 228, y: 16.5 }, { textTruncation: "ENDING" }),
    text(
      4,
      clamp,
      { x: 228, y: 33 },
      { textTruncation: "ENDING", maxLines: 2 },
    ),
    text(5, "Plain label", { x: 70, y: 16.5 }),
    text(
      6,
      "Bad clamp",
      { x: 70, y: 16.5 },
      { textTruncation: "ENDING", maxLines: 0 },
    ),
  );

async function importDocument(doc: KiwiDocument) {
  const { scene, nodes } = toNativeScene(doc, { title: "T" });
  const figma = createMockFigma();
  const sent: MainMessage[] = [];
  const session = new ImportSession(figma.api as unknown as PluginAPI, (m) =>
    sent.push(m),
  );
  const job = "job-12345678";
  session.begin({ type: "import.begin", job, scene, options } as never);
  session.nodes({ type: "import.nodes", job, offset: 0, nodes } as never);
  await session.commit(job);
  expect(sent.at(-1)?.type).toBe("import.done");
  const [frame] = (dump(figma.page) as Dumped).children ?? [];
  const byName = new Map(
    (frame?.children ?? []).map((node) => [node.name, node]),
  );
  return { nodes, byName };
}

describe("text truncation reaches Figma", () => {
  it("carries the browser's ellipsis and line clamp through the native scene", () => {
    const { nodes } = toNativeScene(kiwi(), { title: "T" });
    const get = (name: string) =>
      nodes.find((n) => n.type === "TEXT" && n.name === name);
    expect(get(ellipsis)).toMatchObject({ truncation: {} });
    expect(get(clamp)).toMatchObject({ truncation: { maxLines: 2 } });
    expect(get("Plain label")).not.toHaveProperty("truncation");
    // A clamp that is not a usable line count still truncates, without a limit.
    const bad = get("Bad clamp");
    expect(bad).toMatchObject({ truncation: {} });
    expect(bad && "truncation" in bad && bad.truncation).not.toHaveProperty(
      "maxLines",
    );
  });

  it("keeps an ellipsized single line at its container width and truncates it", async () => {
    const { byName } = await importDocument(kiwi());
    const node = byName.get(ellipsis);
    expect(node?.w).toBe(228);
    expect(node?.props).toMatchObject({
      textAutoResize: "NONE",
      textTruncation: "ENDING",
    });
  });

  it("limits a line clamp to its line count and lets the height follow", async () => {
    const { byName } = await importDocument(kiwi());
    expect(byName.get(clamp)?.props).toMatchObject({
      textAutoResize: "HEIGHT",
      textTruncation: "ENDING",
      maxLines: 2,
    });
  });

  it("leaves ordinary text auto-sized and untruncated", async () => {
    const { byName } = await importDocument(kiwi());
    const plain = byName.get("Plain label")?.props;
    expect(plain).toMatchObject({ textAutoResize: "WIDTH_AND_HEIGHT" });
    expect(plain?.textTruncation).toBeUndefined();
  });
});
