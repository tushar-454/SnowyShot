import { sha1 } from "@noble/hashes/legacy.js";
import { sha256 } from "@noble/hashes/sha2.js";

export async function hash(
  algorithm: "SHA-1" | "SHA-256",
  bytes: Uint8Array<ArrayBuffer>,
) {
  if (globalThis.crypto?.subtle)
    return new Uint8Array(await crypto.subtle.digest(algorithm, bytes));
  return (algorithm === "SHA-1" ? sha1 : sha256)(bytes);
}
