import { gunzipSync } from "fflate";
import fonts from "virtual:bundled-fonts";

const cache = new Map<string, ArrayBuffer>();

/** Fallback metric fonts embedded in ui.html. They never leave the plugin. */
export async function bundledFont(name: string): Promise<ArrayBuffer> {
  const hit = cache.get(name);
  if (hit) return hit;
  const encoded = (fonts as Record<string, string>)[name];
  if (!encoded) throw new Error(`Bundled font ${name} is missing.`);
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  const raw = gunzipSync(bytes);
  const copy = raw.buffer.slice(
    raw.byteOffset,
    raw.byteOffset + raw.byteLength,
  ) as ArrayBuffer;
  cache.set(name, copy);
  return copy;
}
