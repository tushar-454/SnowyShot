import { maxAssetBytes } from "@snowyshot/engine/scene";
import { readBounded } from "@snowyshot/engine/resources";
import { z } from "zod";
import { extensionApi } from "./extension-api";
import { localResource, mimeByExtension } from "./local-resource";
import { send } from "./messages";
import { getSettings } from "./settings";

export const folderPage = "local-folder.html";
const maxFiles = 5000;
const relativePath = z
  .string()
  .min(1)
  .max(4096)
  .refine(
    (path) =>
      !/[\\\x00-\x1f]/u.test(path) &&
      path.split("/").every((part) => part && part !== "." && part !== ".."),
  );

export const folderPickerRoute = z.object({
  tabId: z.coerce.number().int().nonnegative(),
  documentId: z.guid(),
  token: z.uuid(),
});

// Firefox clones files into another compartment, where instanceof can fail.
const blobSize = Object.getOwnPropertyDescriptor(Blob.prototype, "size")!.get!;
const folderResult = z.strictObject({
  kind: z.literal("snowyshot.local-folder"),
  token: z.uuid(),
  files: z
    .array(
      z.strictObject({
        path: relativePath,
        file: z.custom<Blob>((value) => {
          try {
            const size = blobSize.call(value) as number;
            return size > 0 && size <= maxAssetBytes;
          } catch {
            return false;
          }
        }),
      }),
    )
    .max(maxFiles),
});

let pending: string | undefined;
let selected = new Map<string, Blob>();

export async function openLocalFolder() {
  const token = crypto.randomUUID();
  pending = token;
  try {
    await send({ kind: "local-folder.open", token });
  } catch (error) {
    if (pending === token) pending = undefined;
    throw error;
  }
}

export function clearLocalFolder() {
  pending = undefined;
  selected.clear();
}

export function receiveLocalFolder(
  message: unknown,
  sender: chrome.runtime.MessageSender,
) {
  if (
    !pending ||
    sender.id !== extensionApi.runtime.id ||
    sender.frameId !== 0 ||
    sender.url?.split("?")[0] !== extensionApi.runtime.getURL(folderPage)
  )
    return false;
  const result = folderResult.safeParse(message);
  if (!result.success || result.data.token !== pending) return false;
  pending = undefined;
  selected = new Map(result.data.files.map(({ path, file }) => [path, file]));
  return true;
}

export async function deliverLocalFolder(
  route: z.output<typeof folderPickerRoute>,
  files: FileList,
) {
  const entries = [];
  for (const file of files) {
    const path = file.webkitRelativePath.split("/").slice(1).join("/");
    const suffix = path.toLowerCase().split(".").pop() ?? "";
    if (
      !Object.hasOwn(mimeByExtension, suffix) ||
      !relativePath.safeParse(path).success ||
      file.size === 0 ||
      file.size > maxAssetBytes
    )
      continue;
    if (entries.length === maxFiles)
      throw new Error(
        "Choose a page folder with fewer than 5,001 supported assets.",
      );
    entries.push({ path, file });
  }
  if (!entries.length) throw new Error("This folder has no supported assets.");
  const result = await extensionApi.tabs.sendMessage(
    route.tabId,
    { kind: "snowyshot.local-folder", token: route.token, files: entries },
    { frameId: 0, documentId: route.documentId },
  );
  if (result !== true)
    throw new Error(
      "The capture page changed. Reopen the folder picker from SnowyShot.",
    );
}

export async function readFirefoxLocalFile(url: string, signal: AbortSignal) {
  if (!(await getSettings()).localAssets)
    throw new Error("Local asset reading is disabled.");
  if (document.visibilityState !== "visible")
    throw new Error("Return to the capture tab to read local assets.");
  signal.throwIfAborted();
  const { file, mime, relativePath } = localResource(location.href, url);
  const picked = selected.get(relativePath);
  if (picked) return Blob.prototype.slice.call(picked, 0, undefined, mime);
  const blob = await readBounded(
    await fetch(file, {
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(4500)]),
    }),
  );
  return blob.slice(0, blob.size, mime);
}
