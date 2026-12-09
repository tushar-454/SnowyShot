import JSZip from "jszip";
import { assetBlob, assetFileName, type Asset } from "./assets";
import { saveBlob } from "./actions";
import { send } from "./messages";

const zipBudget = 50 * 1024 * 1024;

export const readAsset = (asset: Asset, signal: AbortSignal) =>
  assetBlob(asset, AbortSignal.any([signal, AbortSignal.timeout(10_000)]));

const isDirectMedia = (asset: Asset) =>
  /^https?:|^file:/i.test(asset.source) &&
  !/\.(m3u8|mpd)(?:[?#]|$)/i.test(asset.source) &&
  !(asset.element instanceof HTMLMediaElement && asset.element.mediaKeys);

/**
 * Saves one asset. Remote video and audio go through the browser download
 * manager and resolve with its job id; everything else is saved locally.
 */
export async function downloadAsset(
  asset: Asset,
  index: number,
  signal: AbortSignal,
): Promise<{ job: number } | { saved: true }> {
  const media = asset.kind === "Video" || asset.kind === "Audio";
  if (media) {
    if (isDirectMedia(asset))
      return {
        job: await send({ kind: "media.download", url: asset.source }, 120_000),
      };
    if (
      !/^(data:|blob:)/.test(asset.source) ||
      (asset.element instanceof HTMLMediaElement && asset.element.mediaKeys)
    )
      throw new Error(
        "This source has no supported direct file. Protected media and segmented streams are excluded.",
      );
  }
  const blob = await readAsset(asset, signal);
  signal.throwIfAborted();
  saveBlob(blob, assetFileName(asset, blob, index));
  return { saved: true };
}

/** Packs readable assets into one ZIP and reports how many were skipped. */
export async function zipAssets(assets: Asset[], signal: AbortSignal) {
  const zip = new JSZip();
  const names = new Set<string>();
  let bytes = 0;
  let failed = 0;
  for (const [i, item] of assets.entries()) {
    try {
      const blob = await readAsset(item, signal);
      if (bytes + blob.size > zipBudget)
        throw new Error("ZIP budget exceeded.");
      bytes += blob.size;
      const name = assetFileName(item, blob, i);
      const unique = names.has(name) ? `${i + 1}-${name}` : name;
      names.add(unique);
      zip.file(unique, await blob.arrayBuffer());
    } catch {
      signal.throwIfAborted();
      failed++;
    }
  }
  if (!names.size)
    throw new Error("The selected assets were unavailable offline.");
  const blob = await zip.generateAsync({ type: "blob" });
  signal.throwIfAborted();
  return { blob, failed };
}
