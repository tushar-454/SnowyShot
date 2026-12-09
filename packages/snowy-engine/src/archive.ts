import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { z } from "zod";
import { toHex } from "./bytes";
import { hash } from "./hash";
import { inspectClipboard } from "./clipboard";
import {
  maxCaptureBytes,
  maxElements,
  sceneSchema,
  type Capture,
} from "./scene";

const files = ["capture.kiwi", "manifest.json", "scene.json"];
const sceneLimit = 5 * 1024 * 1024;
const archiveLimit = maxCaptureBytes + sceneLimit + 4096;
const nodeId = z
  .string()
  .regex(/^\d+:\d+$/)
  .max(30);
const layer = z.strictObject({
  id: nodeId,
  parent: nodeId.optional(),
  type: z.string().min(1).max(60),
  name: z.string().max(200).optional(),
  bounds: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional(),
});
const archiveScene = sceneSchema.extend({
  graph: z
    .array(layer)
    .max(maxElements * 16)
    .optional(),
});
const manifestSchema = z.strictObject({
  format: z.literal("snowyshot"),
  version: z.literal(1),
  capture: z.string().regex(/^[a-f0-9]{64}$/),
  scene: z.string().regex(/^[a-f0-9]{64}$/),
});
const digest = async (bytes: Uint8Array<ArrayBuffer>) =>
  toHex(await hash("SHA-256", bytes));

export async function exportCapture(capture: Capture) {
  if (capture.bytes.length > maxCaptureBytes)
    throw new Error("Capture exceeds the archive limit.");
  const design = inspectClipboard(capture.bytes);
  const graph = design.nodeChanges.map((node) => ({
    id: `${node.guid.sessionID}:${node.guid.localID}`,
    parent:
      node.parentIndex &&
      `${node.parentIndex.guid.sessionID}:${node.parentIndex.guid.localID}`,
    type: node.type,
    name: node.name?.slice(0, 200),
    bounds: node.size
      ? [
          node.transform?.m02 ?? 0,
          node.transform?.m12 ?? 0,
          node.size.x,
          node.size.y,
        ]
      : undefined,
  }));
  let scene = new Uint8Array(
    strToU8(JSON.stringify(archiveScene.parse({ ...capture.scene, graph }))),
  );
  if (scene.length > sceneLimit) {
    // The graph is an optional convenience copy of the Kiwi data. Very large
    // captures keep the authoritative capture.kiwi and drop only the graph.
    scene = new Uint8Array(
      strToU8(JSON.stringify(archiveScene.parse(capture.scene))),
    );
    if (scene.length > sceneLimit)
      throw new Error("The scene description exceeds the archive limit.");
  }
  const manifest = {
    format: "snowyshot",
    version: 1,
    capture: await digest(capture.bytes),
    scene: await digest(scene),
  };
  const bytes = zipSync(
    {
      "manifest.json": strToU8(JSON.stringify(manifest)),
      "capture.kiwi": capture.bytes,
      "scene.json": scene,
    },
    { level: 0 },
  );
  return new Blob([new Uint8Array(bytes)], { type: "application/zip" });
}

function verifyIndex(bytes: Uint8Array<ArrayBuffer>) {
  const size = bytes.length;
  if (size > archiveLimit || size < 22)
    throw new Error("Archive size is out of bounds.");
  const view = new DataView(bytes.buffer);
  const end = size - 22;
  const u16 = (at: number) => view.getUint16(at, true);
  const u32 = (at: number) => view.getUint32(at, true);
  if (
    u32(end) !== 0x06054b50 ||
    u32(end + 4) !== 0 ||
    u16(end + 8) !== files.length ||
    u16(end + 10) !== files.length ||
    u16(end + 20) !== 0
  ) {
    throw new Error("Expected a version 1 SnowyShot archive.");
  }
  const index = u32(end + 16);
  if (index + u32(end + 12) !== end)
    throw new Error("Invalid ZIP index boundaries.");
  const seen = new Set<string>();
  let cursor = index;
  let local = 0;
  for (let i = 0; i < files.length; i++) {
    if (
      cursor + 46 > end ||
      u32(cursor) !== 0x02014b50 ||
      u16(cursor + 10) !== 0 ||
      (u16(cursor + 8) & ~0x800) !== 0 ||
      u32(cursor + 20) !== u32(cursor + 24) ||
      u16(cursor + 34) !== 0
    ) {
      throw new Error("Only stored SnowyShot entries are supported.");
    }
    const length = u16(cursor + 28);
    const next = cursor + 46 + length;
    if (
      next > end ||
      u16(cursor + 30) ||
      u16(cursor + 32) ||
      u32(cursor + 42) !== local ||
      local + 30 + length > index ||
      u32(local) !== 0x04034b50 ||
      u16(local + 8) !== 0 ||
      u16(local + 6) !== u16(cursor + 8) ||
      u16(local + 26) !== length ||
      u16(local + 28) ||
      u32(local + 18) !== u32(cursor + 20) ||
      u32(local + 22) !== u32(cursor + 20) ||
      u32(local + 14) !== u32(cursor + 16)
    ) {
      throw new Error("Invalid ZIP entry boundaries.");
    }
    const name = strFromU8(bytes.subarray(cursor + 46, next));
    if (
      !files.includes(name) ||
      seen.has(name) ||
      name !== strFromU8(bytes.subarray(local + 30, local + 30 + length))
    ) {
      throw new Error("Unexpected or duplicate ZIP entry.");
    }
    const entrySize = u32(cursor + 20);
    const limit =
      name === "capture.kiwi"
        ? maxCaptureBytes
        : name === "manifest.json"
          ? 1024
          : sceneLimit;
    if (entrySize > limit) throw new Error("Archive entry is too large.");
    local += 30 + length + entrySize;
    seen.add(name);
    cursor = next;
  }
  if (cursor !== end || local !== index)
    throw new Error("Invalid ZIP entry lengths.");
}

export async function importCapture(file: Blob): Promise<Capture> {
  if (file.size > archiveLimit)
    throw new Error("SnowyShot archive is too large.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  verifyIndex(bytes);
  const entries = unzipSync(bytes);
  const manifestBytes = entries["manifest.json"];
  const sceneBytes = entries["scene.json"];
  const design = entries["capture.kiwi"];
  if (!manifestBytes || !sceneBytes || !design)
    throw new Error("Archive entries are missing.");
  const manifest = manifestSchema.parse(JSON.parse(strFromU8(manifestBytes)));
  if (
    (await digest(sceneBytes)) !== manifest.scene ||
    (await digest(design)) !== manifest.capture
  ) {
    throw new Error("Capture integrity check failed.");
  }
  const { graph, ...scene } = archiveScene.parse(
    JSON.parse(strFromU8(sceneBytes)),
  );
  const message = inspectClipboard(design);
  if (
    message.nodeChanges.length !== scene.counts.layers ||
    (graph &&
      (graph.length !== scene.counts.layers ||
        graph.some((node, index) => {
          const change = message.nodeChanges[index];
          return (
            !change ||
            node.type !== change.type ||
            node.id !== `${change.guid.sessionID}:${change.guid.localID}` ||
            node.parent !==
              (change.parentIndex &&
                `${change.parentIndex.guid.sessionID}:${change.parentIndex.guid.localID}`)
          );
        })))
  ) {
    throw new Error("Capture metadata does not match the Figma data.");
  }
  return { scene, bytes: design };
}

export function embeddedImages(bytes: Uint8Array<ArrayBuffer>) {
  const message = inspectClipboard(bytes);
  const entries = new Map<string, Blob>();
  if (!Array.isArray(message.blobs)) return entries;
  for (const [i, blob] of message.blobs.entries()) {
    const data: unknown = blob?.bytes;
    if (!(data instanceof Uint8Array)) continue;
    let type = "";
    if (
      data[0] === 0x89 &&
      data[1] === 0x50 &&
      data[2] === 0x4e &&
      data[3] === 0x47
    )
      type = "png";
    else if (data[0] === 0xff && data[1] === 0xd8) type = "jpeg";
    else if (data[0] === 0x47 && data[1] === 0x49 && data[2] === 0x46)
      type = "gif";
    if (type)
      entries.set(
        `asset-${i + 1}.${type}`,
        new Blob([new Uint8Array(data)], { type: `image/${type}` }),
      );
  }
  return entries;
}
