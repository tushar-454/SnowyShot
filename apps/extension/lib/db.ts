import { toHex } from "@snowyshot/engine/bytes";
import Dexie, { type Table } from "dexie";
import type { Capture, Scene } from "@snowyshot/engine";

type Entry = {
  id: string;
  scene: Scene;
  hash: string;
  size: number;
  created: string;
};
type Payload = { hash: string; blob: Blob };
type Shot = {
  id: string;
  png: Blob;
  width: number;
  height: number;
  created: number;
};
class CaptureDatabase extends Dexie {
  captures!: Table<Entry, string>;
  payloads!: Table<Payload, string>;
  screenshots!: Table<Shot, string>;
  constructor() {
    super("SnowyShot");
    this.version(1).stores({ captures: "id,created,hash", payloads: "hash" });
    this.version(2).stores({
      captures: "id,created,hash",
      payloads: "hash",
      screenshots: "id,created",
    });
  }
}
export const db = new CaptureDatabase();

async function remove(id: string) {
  const entry = await db.captures.get(id);
  if (!entry) return;
  await db.captures.delete(id);
  if (!(await db.captures.where("hash").equals(entry.hash).count()))
    await db.payloads.delete(entry.hash);
}

export async function storeCapture(
  capture: Capture,
  retention: number,
  id = crypto.randomUUID(),
) {
  const hash = toHex(
    new Uint8Array(await crypto.subtle.digest("SHA-256", capture.bytes)),
  );
  await db.transaction("rw", db.captures, db.payloads, async () => {
    if (!(await db.payloads.get(hash))) {
      await db.payloads.put({ hash, blob: new Blob([capture.bytes]) });
    }
    await db.captures.add({
      id,
      hash,
      scene: capture.scene,
      size: capture.bytes.length,
      created: capture.scene.created,
    });
    const overflow = await db.captures
      .orderBy("created")
      .reverse()
      .offset(retention)
      .primaryKeys();
    for (const expired of overflow) await remove(expired);
  });
  return id;
}

export async function readCapture(id: string): Promise<Capture> {
  return db.transaction("r", db.captures, db.payloads, async () => {
    const entry = await db.captures.get(id);
    const payload = entry && (await db.payloads.get(entry.hash));
    if (!entry || !payload)
      throw new Error("This capture is no longer in the library.");
    return {
      scene: entry.scene,
      bytes: new Uint8Array(await payload.blob.arrayBuffer()),
    };
  });
}

export async function deleteCapture(id: string) {
  await db.transaction("rw", db.captures, db.payloads, () => remove(id));
}

export async function clearCaptures() {
  await db.transaction("rw", db.captures, db.payloads, async () => {
    await db.captures.clear();
    await db.payloads.clear();
  });
}

export async function libraryBytes() {
  let size = 0;
  await db.payloads.each((payload) => {
    size += payload.blob.size;
  });
  return size;
}

const maxShots = 4;
/** Holds a screenshot for the preview tab. Only the newest few are kept. */
export async function stashScreenshot(shot: Omit<Shot, "id" | "created">) {
  const id = crypto.randomUUID();
  await db.transaction("rw", db.screenshots, async () => {
    await db.screenshots.add({ ...shot, id, created: Date.now() });
    const stale = await db.screenshots
      .orderBy("created")
      .reverse()
      .offset(maxShots)
      .primaryKeys();
    await db.screenshots.bulkDelete(stale);
  });
  return id;
}

export const readScreenshot = (id: string) => db.screenshots.get(id);
export const deleteScreenshot = (id: string) => db.screenshots.delete(id);
