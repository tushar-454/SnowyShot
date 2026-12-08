/**
 * Bounded waiting for Figma API calls.
 *
 * Figma's async APIs cannot be cancelled and document no timeout. A timeout
 * here only stops *our* wait; the underlying call may still finish later. Late
 * results must therefore never be trusted to change an import that has moved on.
 */

export type Settled<T> =
  | { ok: true; value: T }
  | { ok: false; reason: "timeout" | "rejected"; error?: unknown };

/** Resolves with the outcome of `promise`, or `timeout` after `ms`. Never rejects. */
export function settleWithin<T>(
  promise: PromiseLike<T>,
  ms: number,
): Promise<Settled<T>> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (result: Settled<T>) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(
      () => finish({ ok: false, reason: "timeout" }),
      ms,
    );
    Promise.resolve(promise).then(
      (value) => finish({ ok: true, value }),
      (error: unknown) => finish({ ok: false, reason: "rejected", error }),
    );
  });
}

/** A promise that settles once `signal()` becomes true, polled cheaply by callers via `trip()`. */
export function createGate() {
  let trip: () => void = () => {};
  const promise = new Promise<void>((resolve) => (trip = resolve));
  return { promise, trip: () => trip() };
}

/** Runs `worker` over `items` with at most `limit` in flight. */
export async function pool<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<void>,
  stop: () => boolean = () => false,
) {
  let next = 0;
  const lanes = Array.from(
    { length: Math.max(1, Math.min(limit, items.length)) },
    async () => {
      while (!stop()) {
        const index = next++;
        const item = items[index];
        if (index >= items.length || item === undefined) return;
        await worker(item, index);
      }
    },
  );
  await Promise.all(lanes);
}
