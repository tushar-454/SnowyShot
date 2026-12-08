/**
 * One progress model for the whole import. Each step owns a slice of a single
 * 0-99 scale and reports its own measured counts inside that slice. The scale
 * only reaches 100 when the import has actually completed, which the store
 * signals by changing phase, never by this module.
 */

export type Step =
  | "reading"
  | "rendering"
  | "converting"
  | "transferring"
  | "starting"
  | "fonts"
  | "images"
  | "layers"
  | "styles"
  | "finishing"
  | "cancelling";

/** Slice of the overall scale owned by each step: [from, to). */
const slices: Record<Step, [number, number]> = {
  reading: [0, 3],
  rendering: [3, 30],
  converting: [30, 55],
  transferring: [55, 63],
  starting: [63, 65],
  fonts: [65, 72],
  images: [72, 76],
  layers: [76, 95],
  styles: [95, 97],
  finishing: [97, 99],
  cancelling: [0, 0],
};

/** Order steps run in; used to ignore a late message from an earlier step. */
export const stepRank: Record<Step, number> = {
  reading: 0,
  rendering: 1,
  converting: 2,
  transferring: 3,
  starting: 4,
  fonts: 5,
  images: 6,
  layers: 7,
  styles: 8,
  finishing: 9,
  cancelling: 10,
};

export interface Counts {
  done: number;
  total: number;
}

/** Overall percent (0-99), or undefined when it cannot be measured honestly. */
export function overallPercent(
  step: Step,
  counts?: Counts,
): number | undefined {
  if (step === "cancelling") return undefined;
  const [from, to] = slices[step];
  if (!counts || counts.total <= 0) {
    // Steps with per-item counts are indeterminate until a total is known.
    return step === "fonts" ||
      step === "images" ||
      step === "layers" ||
      step === "transferring" ||
      step === "rendering" ||
      step === "converting"
      ? undefined
      : from;
  }
  const fraction = Math.min(1, Math.max(0, counts.done / counts.total));
  return Math.min(99, Math.round(from + (to - from) * fraction));
}

export const stepTitle: Record<Step, string> = {
  reading: "Reading file",
  rendering: "Rendering page",
  converting: "Analyzing layout",
  transferring: "Sending to Figma",
  starting: "Starting in Figma",
  fonts: "Loading Figma fonts",
  images: "Adding images",
  layers: "Creating native layers",
  styles: "Creating styles",
  finishing: "Finishing import",
  cancelling: "Cancelling",
};

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** The measured counts of the current step, for example "6 of 8 fonts ready". */
export function stepDetail(step: Step, counts?: Counts): string | undefined {
  if (!counts || counts.total <= 0) return undefined;
  const of = `${counts.done.toLocaleString("en-US")} of`;
  switch (step) {
    case "fonts":
      return `${of} ${plural(counts.total, "font")} ready`;
    case "images":
      return `${of} ${plural(counts.total, "image")}`;
    case "layers":
      return `${of} ${plural(counts.total, "layer")}`;
    case "transferring":
      return `${of} ${counts.total.toLocaleString("en-US")} parts sent`;
    default:
      return undefined;
  }
}

/** Maps a stage reported by the main thread to a UI step. */
export const stepOfStage = {
  preparing: "starting",
  fonts: "fonts",
  images: "images",
  layers: "layers",
  styles: "styles",
  finishing: "finishing",
} as const satisfies Record<string, Step>;
