/// <reference types="wxt/vite-builder-env" />

// Firefox exposes its promise-based WebExtension methods on `browser`.
export const extensionApi =
  (import.meta.env.FIREFOX &&
    (globalThis as typeof globalThis & { browser?: typeof chrome }).browser) ||
  globalThis.chrome;
