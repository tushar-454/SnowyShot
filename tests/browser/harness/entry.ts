import {
  SnowyEngine,
  type Coverage,
  type CoverageReport,
  type Scene,
} from "@snowyshot/engine";
import { toBase64 } from "@snowyshot/engine/bytes";

export interface HarnessOptions {
  selector?: string;
  fullPage?: boolean;
  autoLayout?: boolean;
  includeFields?: boolean;
  audit?: boolean;
}

export interface HarnessResult {
  base64: string;
  scene: Scene;
  audit?: CoverageReport;
  coverage?: Coverage;
  wallMs: number;
  stages: { stage: string; at: number }[];
  longTasks: number;
}

declare global {
  interface Window {
    snowy: {
      run(options?: HarnessOptions): Promise<HarnessResult>;
      /** Closed shadow roots recorded by the test's init script. */
      closedRoots?: WeakMap<Element, ShadowRoot>;
    };
  }
}

window.snowy = {
  closedRoots: (
    window as unknown as { __closedRoots?: WeakMap<Element, ShadowRoot> }
  ).__closedRoots,
  async run(options = {}) {
    const root = options.selector
      ? document.querySelector(options.selector)
      : document.body;
    if (!root) throw new Error(`No element for ${options.selector}`);
    const stages: { stage: string; at: number }[] = [];
    const started = performance.now();
    const engine = new SnowyEngine();
    const capture = await engine.capture({
      roots: [root],
      fullPage: options.fullPage ?? !options.selector,
      autoLayout: options.autoLayout ?? true,
      includeFields: options.includeFields,
      shadowRoot: (element) =>
        element.shadowRoot ?? window.snowy.closedRoots?.get(element) ?? null,
      audit: options.audit,
      signal: new AbortController().signal,
      bundledFont: async (name) =>
        (await fetch(`/__fonts/${name}`)).arrayBuffer(),
      progress: (stage) =>
        stages.push({ stage, at: performance.now() - started }),
    });
    return {
      base64: toBase64(capture.bytes),
      scene: capture.scene,
      audit: capture.audit,
      coverage: capture.scene.coverage,
      wallMs: performance.now() - started,
      stages,
      longTasks: 0,
    };
  },
};
