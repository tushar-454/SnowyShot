export function fromBase64(data: string) {
  if (typeof Uint8Array.fromBase64 === "function")
    return Uint8Array.fromBase64(data);
  const decoded = atob(data);
  const bytes = new Uint8Array(decoded.length);
  for (let i = 0; i < decoded.length; i++) bytes[i] = decoded.charCodeAt(i);
  return bytes;
}

export function toBase64(bytes: Uint8Array) {
  if (typeof bytes.toBase64 === "function") return bytes.toBase64();
  let data = "";
  for (let i = 0; i < bytes.length; i += 8192) {
    data += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(data);
}

export function toHex(bytes: Uint8Array) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}
