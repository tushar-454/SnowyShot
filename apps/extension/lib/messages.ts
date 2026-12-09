import { extensionApi } from "./extension-api";
import { z } from "zod";
import type { Scene } from "@snowyshot/engine";

const action = z.enum([
  "open",
  "toggle",
  "select",
  "capture",
  "screenshot",
  "screenshot-full",
  "inspect",
  "measure",
  "color",
  "cancel",
]);
const rectangle = z.strictObject({
  x: z.number().finite().min(0).max(100_000),
  y: z.number().finite().min(0).max(100_000),
  width: z.number().finite().positive().max(100_000),
  height: z.number().finite().positive().max(100_000),
});
export const emulation = z.strictObject({
  width: z.number().int().min(240).max(3840),
  height: z.number().int().min(240).max(4000),
  deviceScaleFactor: z.number().min(1).max(4),
  mobile: z.boolean(),
});
const resource = z.url().max(4096);
export const requests = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("file.read"), url: resource }),
  z.strictObject({ kind: z.literal("local-folder.open"), token: z.uuid() }),
  z.strictObject({
    kind: z.literal("font.read"),
    file: z
      .string()
      .regex(/^NotoSans(?:Bengali)?-(?:Regular|Bold|Italic|BoldItalic)\.ttf$/),
  }),
  z.strictObject({
    kind: z.literal("capture.save"),
    bytes: z
      .string()
      .max(45_000_000)
      .regex(/^[A-Za-z0-9+/]*={0,2}$/),
    scene: z.unknown(),
  }),
  z.strictObject({
    kind: z.literal("screen.capture"),
    mode: z.enum(["viewport", "full", "crop"]),
    rect: rectangle.optional(),
    highResolution: z.boolean(),
  }),
  z.strictObject({ kind: z.literal("screen.status") }),
  z.strictObject({ kind: z.literal("shortcuts") }),
  z.strictObject({
    kind: z.literal("screenshot.open"),
    png: z
      .string()
      .max(45_000_000)
      .regex(/^[A-Za-z0-9+/]*={0,2}$/),
    width: z.number().int().min(1).max(100_000),
    height: z.number().int().min(1).max(100_000),
  }),
  z.strictObject({ kind: z.literal("emulate"), device: emulation.nullable() }),
  z.strictObject({ kind: z.literal("media.download"), url: resource }),
  z.strictObject({
    kind: z.literal("media.status"),
    id: z.number().int().nonnegative(),
  }),
  z.strictObject({
    kind: z.literal("media.cancel"),
    id: z.number().int().nonnegative(),
  }),
]);

export const pageCommand = z.strictObject({
  kind: z.literal("snowyshot.page"),
  action,
});
export type Action = z.infer<typeof action>;
export type Device = z.infer<typeof emulation>;
export type Rect = z.infer<typeof rectangle>;
export type Request = z.infer<typeof requests>;
type ResponseValue = {
  "file.read": { bytes: string; mime: string };
  "local-folder.open": undefined;
  "font.read": string;
  "capture.save": boolean;
  "screen.capture": string;
  "screen.status": boolean;
  shortcuts: chrome.commands.Command[];
  "screenshot.open": boolean;
  emulate: undefined;
  "media.download": number;
  "media.status": {
    bytes: number;
    total: number;
    state: string;
    error?: string;
  };
  "media.cancel": undefined;
};
type Reply<T = unknown> = { ok: true; value: T } | { ok: false; error: string };
type TypedRequest<T extends Request["kind"]> = Omit<
  Extract<Request, { kind: T }>,
  "scene"
> & { kind: T } & (T extends "capture.save" ? { scene: Scene } : object);

export async function send<T extends Request["kind"]>(
  request: TypedRequest<T>,
  wait = 25_000,
): Promise<ResponseValue[T]> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const reply: Reply<ResponseValue[T]> = await Promise.race([
      extensionApi.runtime.sendMessage(request),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(
          () => reject(new Error("The browser operation timed out.")),
          wait,
        );
      }),
    ]);
    if (!reply?.ok)
      throw new Error(
        reply?.error ||
          "The extension context is unavailable. Reload the page.",
      );
    return reply.value;
  } finally {
    clearTimeout(timeout);
  }
}
