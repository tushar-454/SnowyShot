import { importCapture } from "@snowyshot/engine/archive";
import { inspectClipboard } from "@snowyshot/engine/clipboard";
import {
  toNativeScene,
  type KiwiDocument,
  type NativeBundle,
} from "@snowyshot/engine/native";
import { InputError } from "./html-file";

/**
 * Reads a `.snowyshot` archive created by the SnowyShot browser extension and
 * converts its stored node document directly. No clipboard is involved and no
 * HTML is rendered: the archive already contains converted layers.
 */
export async function readSnowyShotArchive(
  file: File,
): Promise<{ bundle: NativeBundle; title: string; warnings: string[] }> {
  let capture;
  try {
    capture = await importCapture(file);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (/version 1|Expected a version/i.test(message))
      throw new InputError(
        "This SnowyShot archive uses an unsupported format version.",
        "Update SnowyShot for Figma, or re-export the capture from the browser extension.",
      );
    if (/too large/i.test(message))
      throw new InputError("This archive is too large.");
    throw new InputError(
      "This is not a valid SnowyShot archive.",
      message.slice(0, 160),
    );
  }
  const decoded = inspectClipboard(capture.bytes);
  const bundle = toNativeScene(decoded as unknown as KiwiDocument, {
    title: capture.scene.title,
  });
  return {
    bundle,
    title: capture.scene.title,
    warnings: capture.scene.warnings,
  };
}
