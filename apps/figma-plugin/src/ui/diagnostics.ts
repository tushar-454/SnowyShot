import type { ImportSummary } from "../shared/messages";
import type { Step } from "./progress";

/**
 * A local, structured record of one import. It holds counts, timings and
 * identifiers only: never page HTML, text, images or file contents. Nothing
 * leaves the plugin unless the user copies it.
 */
export interface Diagnostics {
  snowyshot: { build: string; scene: number };
  job: string | undefined;
  input: { kind: string; bytes: number | undefined };
  viewports: { label: string; width: number; height: number }[];
  result: "completed" | "failed" | "cancelled" | "running";
  failedStep?: Step;
  lastStep?: Step;
  lastProgress?: { done: number; total: number };
  stageMs: Partial<Record<Step, number>>;
  totalMs?: number;
  scene?: { nodes: number; assets: number; assetBytes: number };
  render?: { sourceElements: number; renderedElements: number };
  scripts?: {
    scripts: number;
    external: number;
    buildsDom: boolean;
    templates: number;
    noscripts: number;
    scriptDependent: boolean;
  };
  figma?: NonNullable<ImportSummary["stats"]> & {
    warnings: number;
    substitutions: number;
  };
  pipelineWarnings: number;
  error?: { message: string; detail?: string };
}

export function emptyDiagnostics(build: string): Diagnostics {
  return {
    snowyshot: { build, scene: 1 },
    job: undefined,
    input: { kind: "unknown", bytes: undefined },
    viewports: [],
    result: "running",
    stageMs: {},
    pipelineWarnings: 0,
  };
}

export const diagnosticsJson = (diagnostics: Diagnostics) =>
  JSON.stringify(diagnostics, null, 2);

/** Copies text from inside Figma's plugin iframe, where the async API can be denied. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.append(area);
    area.select();
    try {
      return document.execCommand("copy");
    } catch {
      return false;
    } finally {
      area.remove();
    }
  }
}
