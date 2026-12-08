import { expect, test } from "vitest";
import { encodeFigmaData, parseClipboardHtml } from "@figit/fig-kiwi";
import {
  exportCapture,
  importCapture,
} from "../../packages/snowy-engine/src/archive";
import {
  clipboardHtml,
  inspectClipboard,
  validateLayers,
} from "../../packages/snowy-engine/src/clipboard";
import type { Capture } from "../../packages/snowy-engine/src/scene";

const guid = (localID: number) => ({ sessionID: 0, localID });
function capture(): Capture {
  const nodes = [
    { guid: guid(0), type: "DOCUMENT" },
    {
      guid: guid(1),
      type: "CANVAS",
      parentIndex: { guid: guid(0), position: "0" },
    },
    {
      guid: guid(2),
      type: "FRAME",
      parentIndex: { guid: guid(1), position: "0" },
      size: { x: 120, y: 84 },
    },
    {
      guid: guid(3),
      type: "TEXT",
      parentIndex: { guid: guid(2), position: "0" },
      textData: { characters: "বাংলা" },
    },
  ];
  const { figBytes } = encodeFigmaData({
    type: "NODE_CHANGES",
    nodeChanges: nodes,
  });
  return {
    bytes: new Uint8Array(figBytes),
    scene: {
      title: "Local",
      created: "2026-12-08T00:00:00.000Z",
      frames: [{ x: 0, y: 0, width: 120, height: 84, name: "Local" }],
      fonts: [],
      warnings: [],
      counts: { elements: 2, layers: nodes.length, assets: 0, assetBytes: 0 },
      durationMs: 12,
    },
  };
}

test("encodes the native clipboard envelope and round-trips portable bytes", async () => {
  const original = capture();
  const parsed = parseClipboardHtml(clipboardHtml(original.bytes));
  expect(parsed.fig).toEqual(original.bytes);
  const message = inspectClipboard(original.bytes);
  expect(message.nodeChanges).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        type: "TEXT",
        textData: { characters: "বাংলা" },
      }),
    ]),
  );
  expect(await importCapture(await exportCapture(original))).toEqual(original);
});

test("rejects malformed ZIP paths, corrupted entries, and missing Figma parents", async () => {
  const archived = new Uint8Array(
    await (await exportCapture(capture())).arrayBuffer(),
  );
  const corrupt = archived.slice();
  corrupt[31] = 0x2f;
  await expect(importCapture(new Blob([corrupt]))).rejects.toThrow();
  const tampered = archived.slice();
  tampered[60] ^= 1;
  await expect(importCapture(new Blob([tampered]))).rejects.toThrow();
  await expect(
    importCapture(new Blob([archived.slice(0, -1)])),
  ).rejects.toThrow();
  expect(() =>
    validateLayers([
      { guid: guid(0), type: "DOCUMENT" },
      {
        guid: guid(1),
        type: "CANVAS",
        parentIndex: { guid: guid(0), position: "0" },
      },
      {
        guid: guid(2),
        type: "FRAME",
        parentIndex: { guid: guid(7), position: "0" },
      },
    ]),
  ).toThrow(/parent/);
});
