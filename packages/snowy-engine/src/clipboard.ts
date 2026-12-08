import {
  composeClipboardHtml,
  decodeFigmaData,
  encodeFigmaData,
} from "@figit/fig-kiwi";
import { Inflate } from "fflate";
import { toBase64 } from "./bytes";
import { maxCaptureBytes, maxElements } from "./scene";

const key = (guid: { sessionID: number; localID: number }) =>
  `${guid.sessionID}:${guid.localID}`;

type NodeShape = {
  name?: string;
  guid: { sessionID: number; localID: number };
  parentIndex?: {
    guid: { sessionID: number; localID: number };
    position: string;
  };
  type: string;
  size?: { x: number; y: number };
  transform?: Record<string, number>;
};

export function validateLayers(nodes: NodeShape[]) {
  if (
    !Array.isArray(nodes) ||
    nodes.length < 3 ||
    nodes.length > maxElements * 16
  ) {
    throw new Error("Unexpected Figma layer count.");
  }
  const ids = new Map<string, NodeShape>();
  for (const node of nodes) {
    if (!node?.guid || typeof node.type !== "string")
      throw new Error("Invalid Figma layer structure.");
    const { localID, sessionID } = node.guid;
    const id = key(node.guid);
    if (
      !Number.isSafeInteger(localID) ||
      !Number.isSafeInteger(sessionID) ||
      ids.has(id)
    ) {
      throw new Error("Invalid Figma layer identifier.");
    }
    if (
      node.size &&
      [node.size.x, node.size.y].some(
        (value) => !Number.isFinite(value) || value < 0 || value > 1_000_000,
      )
    ) {
      throw new Error("Invalid Figma layer dimensions.");
    }
    if (
      node.transform &&
      Object.values(node.transform).some(
        (value) => !Number.isFinite(value) || Math.abs(value) > 1_000_000,
      )
    ) {
      throw new Error("Invalid Figma layer transform.");
    }
    ids.set(id, node);
  }
  const resolved = new Set<string>();
  for (const id of ids.keys()) {
    const path = new Set<string>();
    let cursor: string | undefined = id;
    while (cursor && !resolved.has(cursor)) {
      if (path.has(cursor)) throw new Error("Cyclic Figma layer hierarchy.");
      const node = ids.get(cursor);
      if (!node) throw new Error("Figma layer has a missing parent.");
      path.add(cursor);
      cursor = node.parentIndex ? key(node.parentIndex.guid) : undefined;
    }
    for (const item of path) resolved.add(item);
  }
}

export function clipboardHtml(bytes: Uint8Array<ArrayBuffer>) {
  return composeClipboardHtml(toBase64(bytes));
}

let canonicalSchema: Uint8Array | undefined;
function schemaChunk(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const length = view.getUint32(12, true);
  return bytes.subarray(0, 16 + length);
}

export function inspectClipboard(bytes: Uint8Array<ArrayBuffer>) {
  if (bytes.length < 24 || bytes.length > maxCaptureBytes)
    throw new Error("Invalid Figma data size.");
  const header = schemaChunk(bytes);
  canonicalSchema ??= schemaChunk(
    encodeFigmaData({ type: "NODE_CHANGES" }).figBytes,
  );
  if (
    header.length !== canonicalSchema.length ||
    canonicalSchema.some((value, i) => header[i] !== value)
  ) {
    throw new Error("Unrecognized SnowyShot Figma schema.");
  }
  const offset = header.length;
  const data = bytes.subarray(offset + 4);
  if (
    bytes.length < offset + 5 ||
    new DataView(bytes.buffer, bytes.byteOffset).getUint32(offset, true) !==
      data.length
  ) {
    throw new Error("Invalid Figma data length.");
  }
  // A streaming pass bounds the decoder's later allocation even for hostile archives.
  let size = 0;
  const inflater = new Inflate((chunk) => {
    size += chunk.length;
    if (size > maxCaptureBytes)
      throw new Error("Figma data exceeds the expanded size limit.");
  });
  for (let i = 0; i < data.length; i += 2048) {
    inflater.push(data.subarray(i, i + 2048), i + 2048 >= data.length);
  }
  const decoded = decodeFigmaData(bytes).message;
  if (decoded.type !== "NODE_CHANGES" || !Array.isArray(decoded.nodeChanges)) {
    throw new Error("Invalid Figma design data.");
  }
  validateLayers(decoded.nodeChanges as NodeShape[]);
  if (!decoded.nodeChanges.some((node) => node.type === "FRAME"))
    throw new Error("Figma design contains no frame.");
  return {
    ...decoded,
    nodeChanges: decoded.nodeChanges as NodeShape[],
    blobs: decoded.blobs,
  };
}
