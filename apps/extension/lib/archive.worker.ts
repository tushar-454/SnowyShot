import { importCapture } from "@snowyshot/engine/archive";

self.addEventListener("message", (event: MessageEvent<Blob>) => {
  if (!(event.data instanceof Blob)) {
    self.postMessage({ ok: false, error: "Expected a SnowyShot archive." });
    return;
  }
  void importCapture(event.data).then(
    (capture) =>
      self.postMessage(
        { ok: true, capture },
        { transfer: [capture.bytes.buffer] },
      ),
    (error: unknown) =>
      self.postMessage({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      }),
  );
});
