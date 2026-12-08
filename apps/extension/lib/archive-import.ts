import type { Capture } from "@snowyshot/engine";

type Result = { ok: true; capture: Capture } | { ok: false; error: string };

export function openArchive(file: Blob): Promise<Capture> {
  const worker = new Worker(new URL("./archive.worker.ts", import.meta.url), {
    type: "module",
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  return new Promise<Capture>((resolve, reject) => {
    timer = setTimeout(
      () => reject(new Error("Archive validation timed out.")),
      20_000,
    );
    worker.addEventListener(
      "message",
      (event: MessageEvent<Result>) => {
        if (event.data.ok) resolve(event.data.capture);
        else reject(new Error(event.data.error));
      },
      { once: true },
    );
    worker.addEventListener(
      "error",
      () => reject(new Error("The archive could not be opened.")),
      { once: true },
    );
    worker.addEventListener(
      "messageerror",
      () => reject(new Error("The archive contains unreadable data.")),
      { once: true },
    );
    worker.postMessage(file);
  }).finally(() => {
    clearTimeout(timer);
    worker.terminate();
  });
}
