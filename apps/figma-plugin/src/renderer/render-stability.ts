import { limits, type Warn } from "./policy";

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const id = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(id);
        reject(signal.reason);
      },
      { once: true },
    );
  });

/** Resolves on the next animation frame, or after `ms` when frames are throttled. */
function frame(win: Window, ms = 60) {
  return new Promise<void>((resolve) => {
    const id = setTimeout(resolve, ms);
    win.requestAnimationFrame(() => {
      clearTimeout(id);
      resolve();
    });
  });
}

async function within<T>(work: Promise<T>, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<"timeout">((resolve) => {
        timer = setTimeout(() => resolve("timeout"), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export interface SettleReport {
  fullHeight: number;
  fullWidth: number;
  unresolvedImages: number;
  failedFonts: string[];
  timedOut: boolean;
}

const documentHeight = (doc: Document) =>
  Math.ceil(
    Math.max(
      doc.documentElement.scrollHeight,
      doc.body?.scrollHeight ?? 0,
      doc.documentElement.clientHeight,
    ),
  );

/**
 * Waits for local styles, fonts and images to settle, then for layout to hold
 * still. Every wait is bounded; unresolved resources are reported.
 */
export async function settle(
  doc: Document,
  win: Window,
  signal: AbortSignal,
  warn: Warn,
  budget: number = limits.settleMs,
): Promise<SettleReport> {
  const deadline = Date.now() + budget;
  const remaining = () => Math.max(50, deadline - Date.now());
  let timedOut = false;

  const faces = Array.from(doc.fonts).slice(0, 96);
  const fonts = within(
    Promise.all(faces.map((face) => face.load().catch(() => undefined))).then(
      () => doc.fonts.ready,
    ),
    remaining(),
  );
  const images = Array.from(
    doc.querySelectorAll<HTMLImageElement>("img"),
  ).slice(0, 2000);
  const decoded = within(
    Promise.all(images.map((img) => img.decode().catch(() => undefined))),
    remaining(),
  );
  const [fontResult, imageResult] = await Promise.all([fonts, decoded]);
  if (fontResult === "timeout" || imageResult === "timeout") timedOut = true;
  signal.throwIfAborted();

  await frame(win);
  for (const animation of doc.getAnimations()) {
    try {
      animation.finish();
    } catch {
      /* Infinite animations cannot finish; the freeze style settles them. */
    }
  }
  await frame(win);

  let height = documentHeight(doc);
  let stable = 0;
  while (stable < 2 && Date.now() < deadline) {
    await sleep(40, signal);
    await frame(win, 30);
    const next = documentHeight(doc);
    stable = next === height ? stable + 1 : 0;
    height = next;
  }
  if (stable < 2) timedOut = true;

  const unresolvedImages = images.filter(
    (img) => !img.complete || img.naturalWidth === 0,
  ).length;
  const failedFonts = faces
    .filter((face) => face.status === "error")
    .map((face) => face.family.replace(/^["']|["']$/g, ""));
  if (unresolvedImages)
    warn(`${unresolvedImages} image(s) could not be decoded.`);
  if (failedFonts.length)
    warn(
      `Embedded font data could not be loaded: ${[...new Set(failedFonts)].join(", ")}.`,
    );
  if (timedOut)
    warn(
      "Rendering did not fully settle before the time limit; the layout may be incomplete.",
    );

  return {
    fullHeight: height,
    fullWidth: Math.ceil(
      Math.max(
        doc.documentElement.scrollWidth,
        doc.documentElement.clientWidth,
      ),
    ),
    unresolvedImages,
    failedFonts,
    timedOut,
  };
}
