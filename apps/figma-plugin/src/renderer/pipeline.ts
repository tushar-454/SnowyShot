import type { NativeBundle } from "@snowyshot/engine/native";
import { convertInFrame } from "./frame-host";
import type { ColorScheme } from "./css";
import type { AssetResolver } from "./policy";
import type { FrameResult } from "../frame/protocol";
import { likelyScriptDependent, type ScriptSignals } from "./sanitizer";

export interface Viewport {
  label: string;
  width: number;
  height: number;
}

export interface PageInput {
  /** Display name, usually the file name. */
  name: string;
  html: string;
  /** Path used to resolve relative URLs. */
  entry: string;
  resolver: AssetResolver;
}

export interface PipelineOptions {
  scheme: ColorScheme;
  autoLayout: boolean;
  signal: AbortSignal;
  warn: (message: string) => void;
  bundledFont: (name: string) => Promise<ArrayBuffer>;
  progress: (stage: string, percent: number) => void;
  /** Source of the trusted frame bundle. */
  frameScript: string;
  /** Hosts the offscreen render frame. */
  host?: HTMLElement;
}

export interface PageResult {
  bundle: NativeBundle;
  report: FrameResult["report"];
  title: string;
  engineWarnings: string[];
  elements: number;
  /** What the page's scripts would have done; scripts are never run. */
  scripts: ScriptSignals;
  /** Probably missing content because the page needs JavaScript. */
  scriptDependent: boolean;
  /** Elements the sanitizer kept before conversion. */
  sourceElements: number;
}

/**
 * HTML -> sanitize -> isolated render frame -> SnowyEngine -> normalized
 * native scene. This is the single conversion path; the Figma output adapter
 * consumes its result.
 */
export async function convertPage(
  input: PageInput,
  viewport: Viewport,
  options: PipelineOptions,
): Promise<PageResult> {
  options.progress("Rendering page", 5);
  const fallbackTitle = input.name.replace(/\.[^.]+$/, "") || "Webpage";
  const outcome = await convertInFrame(input.html, {
    entry: input.entry,
    resolver: input.resolver,
    scheme: options.scheme,
    width: viewport.width,
    height: viewport.height,
    warn: options.warn,
    signal: options.signal,
    host: options.host,
    frameScript: options.frameScript,
    bundledFont: options.bundledFont,
    progress: options.progress,
    options: {
      autoLayout: options.autoLayout,
      fallbackTitle,
      rootName: "",
    },
  });
  const { bundle } = outcome;
  const root = bundle.nodes[bundle.scene.roots[0] ?? 0];
  if (root)
    root.name = `${outcome.title} / ${viewport.label} ${viewport.width}`.slice(
      0,
      200,
    );
  for (const message of outcome.warnings) options.warn(message);
  const scripts = outcome.stats.scriptSignals;
  return {
    scripts,
    scriptDependent: likelyScriptDependent(scripts, outcome.elements),
    sourceElements: outcome.stats.elements,
    bundle,
    report: outcome.report,
    title: outcome.title,
    engineWarnings: outcome.warnings,
    elements: outcome.elements,
  };
}

/** Combines several converted pages or viewports into one scene so they import together. */
export function mergeBundles(
  bundles: readonly NativeBundle[],
  title: string,
): NativeBundle {
  const [only] = bundles;
  if (bundles.length === 1 && only) return only;
  const nodes: NativeBundle["nodes"] = [];
  const assets: NativeBundle["assets"] = [];
  const roots: number[] = [];
  for (const bundle of bundles) {
    const base = nodes.length;
    const assetBase = assets.length;
    for (const asset of bundle.assets)
      assets.push({ ...asset, id: asset.id + assetBase });
    const remap = <T extends { type: string }>(node: T): T => {
      if (!("fills" in node) && !("strokes" in node)) return node;
      const shift = (paints: unknown) =>
        (paints as { type: string; asset?: number }[]).map((p) =>
          p.type === "IMAGE" && p.asset !== undefined
            ? { ...p, asset: p.asset + assetBase }
            : p,
        );
      const copy = { ...node } as Record<string, unknown>;
      if ("fills" in node)
        copy.fills = shift((node as { fills: unknown }).fills);
      if ("strokes" in node)
        copy.strokes = shift((node as { strokes: unknown }).strokes);
      return copy as T;
    };
    for (const node of bundle.nodes) {
      nodes.push({
        ...remap(node),
        id: node.id + base,
        parent: node.parent < 0 ? -1 : node.parent + base,
      });
    }
    for (const root of bundle.scene.roots) roots.push(root + base);
  }
  return {
    scene: {
      version: 1,
      title,
      count: nodes.length,
      roots,
      assets: assets.map((a) => ({
        id: a.id,
        mime: a.mime,
        size: a.bytes.length,
      })),
    },
    nodes,
    assets,
  };
}
