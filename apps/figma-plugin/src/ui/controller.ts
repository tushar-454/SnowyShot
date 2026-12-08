import { maxChunkNodes, type MainMessage } from "../shared/messages";
import {
  viewportPresets,
  type Preferences,
  type ViewportId,
} from "../shared/preferences";
import { emptyResolver } from "../renderer/policy";
import { prepareDocument } from "../renderer/sanitizer";
import {
  convertPage,
  mergeBundles,
  type PageInput,
  type PageResult,
  type Viewport,
} from "../renderer/pipeline";
import {
  InputError,
  readHtmlFile,
  sourceKindOf,
  decodeHtml,
  type SourceKind,
} from "../inputs/html-file";
import { analyzeHtmlCode } from "../inputs/html-code";
import {
  createProjectResolver,
  readProjectZip,
  type Project,
} from "../inputs/website-zip";
import { readSnowyShotArchive } from "../inputs/snowyshot-archive";
import type { NativeBundle } from "@snowyshot/engine/native";
import { activePhases, useStore, type Phase } from "./store";
import type { Transport } from "./transport";
import {
  overallPercent,
  stepOfStage,
  stepRank,
  type Counts,
  type Step,
} from "./progress";
import { emptyDiagnostics, type Diagnostics } from "./diagnostics";

import { buildId } from "../shared/build";

/** How long Cancel waits for the main thread before the UI stops waiting. */
const cancelGraceMs = 4_000;

type FontLoader = (name: string) => Promise<ArrayBuffer>;

interface Held {
  kind: SourceKind;
  name: string;
  /** HTML sources. */
  html?: string;
  project?: Project;
  file?: File;
}

const uid = () =>
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** Viewports for the current preferences, primary first. */
export function viewportsFor(prefs: Preferences): Viewport[] {
  const primary: Viewport =
    prefs.viewport === "custom"
      ? {
          label: "Custom",
          width: prefs.customWidth,
          height: prefs.customHeight,
        }
      : viewportPresets[prefs.viewport];
  const out = [primary];
  for (const id of prefs.extraViewports) {
    const preset = viewportPresets[id as Exclude<ViewportId, "custom">];
    if (!out.some((v) => v.width === preset.width && v.label === preset.label))
      out.push(preset);
  }
  return out;
}

export function describeError(error: unknown) {
  if (error instanceof InputError)
    return { message: error.message, hint: error.hint };
  if (error instanceof DOMException && error.name === "AbortError")
    return { message: "Cancelled." };
  const text = error instanceof Error ? error.message : String(error);
  return {
    message: /too (large|many)|exceed|limit/i.test(text)
      ? text
      : "SnowyShot could not convert this page.",
    detail: text.slice(0, 1800),
  };
}

export class Controller {
  private held: Held | undefined;
  private abort: AbortController | undefined;
  private job: string | undefined;
  private started = 0;
  private pipelineWarnings: string[] = [];
  private incomplete: string[] = [];
  private viewports = 1;
  private unsubscribe: (() => void) | undefined;
  private maxOverall = 0;
  private stepStartedAt = 0;
  private diag: Diagnostics = emptyDiagnostics(buildId);
  private cancelTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly transport: Transport,
    private readonly bundledFont: FontLoader,
    /** Source of the trusted frame bundle injected into the render frame. */
    private readonly frameScript: string,
    private readonly host: () => HTMLElement = () => document.body,
  ) {}

  start() {
    this.unsubscribe = this.transport.subscribe((m) => this.onMain(m));
    this.transport.send({ type: "ui.ready", build: buildId });
  }

  stop() {
    this.unsubscribe?.();
    clearTimeout(this.cancelTimer);
  }

  private set = useStore.getState().set;
  private get state() {
    return useStore.getState();
  }
  private phase(phase: Phase, step?: Step) {
    this.set({ phase });
    if (step) this.report(step);
  }

  /**
   * Moves to a step and shows its measured counts. The overall percent only
   * increases within one import, and ends at 99 until the job completes.
   */
  private report(step: Step, counts?: Counts) {
    const now = performance.now();
    const previous = this.state.step;
    if (previous && previous !== step && this.stepStartedAt) {
      this.diag.stageMs[previous] =
        (this.diag.stageMs[previous] ?? 0) +
        Math.round(now - this.stepStartedAt);
    }
    if (previous !== step) this.stepStartedAt = now;
    const measured = overallPercent(step, counts);
    if (measured !== undefined)
      this.maxOverall = Math.max(this.maxOverall, measured);
    if (step !== "cancelling") {
      this.diag.lastStep = step;
      if (counts) this.diag.lastProgress = counts;
    }
    this.set({
      step,
      progress: counts,
      overall: measured === undefined ? undefined : this.maxOverall,
    });
  }

  private resetProgress() {
    this.maxOverall = 0;
    this.stepStartedAt = 0;
    this.set({ step: undefined, progress: undefined, overall: undefined });
  }

  /** Records how the active import ended, for the diagnostics report. */
  private conclude(
    result: Diagnostics["result"],
    error?: Diagnostics["error"],
  ): Diagnostics {
    const now = performance.now();
    const step = this.state.step;
    if (step && this.stepStartedAt)
      this.diag.stageMs[step] =
        (this.diag.stageMs[step] ?? 0) + Math.round(now - this.stepStartedAt);
    this.diag.result = result;
    this.diag.totalMs = Math.round(now - this.started);
    this.diag.pipelineWarnings = this.pipelineWarnings.length;
    if (result === "failed") this.diag.failedStep = step;
    if (error) this.diag.error = error;
    return structuredClone(this.diag);
  }

  get busy() {
    return activePhases.includes(this.state.phase);
  }

  // ---- inbound from the main thread -------------------------------------

  private onMain(message: MainMessage) {
    switch (message.type) {
      case "main.ready":
        this.set({
          ready: true,
          // Both halves are built together; a mismatch means a stale bundle.
          stale: message.build !== undefined && message.build !== buildId,
          prefs: message.prefs,
          theme: message.theme ?? this.state.theme,
        });
        return;
      case "fonts.list":
        this.set({ fonts: message.families });
        return;
      case "import.accepted":
        if (message.job === this.job)
          this.set({ lastMainAt: performance.now() });
        return;
      case "import.progress": {
        if (message.job !== this.job) return;
        const step = stepOfStage[message.stage];
        const current = this.state.step;
        const counts = { done: message.done, total: message.total };
        // Messages are not assumed to arrive in order: an earlier step, or a
        // lower count within the same step, is stale and ignored.
        if (current && stepRank[step] < stepRank[current]) return;
        if (
          current === step &&
          this.state.progress &&
          counts.total === this.state.progress.total &&
          counts.done < this.state.progress.done
        )
          return;
        this.set({ phase: "inserting", lastMainAt: performance.now() });
        this.report(step, counts);
        return;
      }
      case "import.done": {
        if (message.job !== this.job) return;
        this.finishJob();
        const diagnostics = this.conclude("completed");
        diagnostics.figma = {
          ...(message.summary.stats ?? {
            fonts: { requested: 0, loaded: 0, failed: 0, fallbacks: 0 },
            standIns: 0,
            layerFailures: 0,
            propertyFailures: 0,
            failedWrites: [],
            stageMs: { fonts: 0, images: 0, layers: 0, styles: 0 },
          }),
          warnings: message.summary.warnings.length,
          substitutions: message.summary.substitutions.length,
        };
        const incomplete = [...this.incomplete];
        if (message.summary.stats?.standIns)
          incomplete.push(
            `${message.summary.stats.standIns} layer(s) could not be created and were replaced by empty frames.`,
          );
        this.maxOverall = 100;
        this.set({
          phase: "completed",
          step: undefined,
          progress: undefined,
          overall: 100,
          diagnostics,
          completed: {
            summary: message.summary,
            source: this.state.source,
            durationMs: Math.round(performance.now() - this.started),
            pipelineWarnings: this.pipelineWarnings,
            viewports: this.viewports,
            incomplete,
          },
        });
        return;
      }
      case "import.failed": {
        if (message.job !== this.job) return;
        const step = this.state.step;
        this.finishJob();
        const diagnostics = this.conclude("failed", {
          message: message.message,
          detail: message.detail,
        });
        this.set({
          phase: "failed",
          step: undefined,
          progress: undefined,
          overall: undefined,
          diagnostics,
          failure: {
            message: message.message,
            detail: message.detail,
            rolledBack: message.rolledBack,
            step,
          },
        });
        return;
      }
      case "import.cancelled":
        if (message.job !== this.job) return;
        this.finishJob();
        this.set({
          phase: "cancelled",
          step: undefined,
          progress: undefined,
          overall: undefined,
          diagnostics: this.conclude("cancelled"),
        });
        return;
    }
  }

  /** Ends the active job: late messages for it are ignored from here on. */
  private finishJob() {
    this.job = undefined;
    clearTimeout(this.cancelTimer);
    this.cancelTimer = undefined;
  }

  // ---- source selection -------------------------------------------------

  /** Handles files from the picker or drag and drop. */
  async handleFiles(files: readonly File[]) {
    if (this.busy) return;
    if (this.refuseStale()) return;
    const file = files[0];
    if (!file) return;
    this.set({
      inputError: undefined,
      failure: undefined,
      completed: undefined,
    });
    this.phase("validating", "reading");
    try {
      const kind = sourceKindOf(file.name);
      if (!kind)
        throw new InputError(
          "This file type is not supported.",
          "Choose an HTML file, a website ZIP or a .snowyshot archive.",
        );
      if (kind === "html") {
        const source = await readHtmlFile(file);
        await this.select({ kind, name: source.name, html: source.html });
      } else if (kind === "zip") {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const project = readProjectZip(bytes);
        await this.select({ kind, name: file.name, project });
      } else {
        await this.select({ kind, name: file.name, file });
      }
    } catch (error) {
      this.phase("idle");
      this.set({ inputError: describeError(error) });
    }
  }

  /** Imports pasted HTML code. */
  async handleCode(code: string) {
    if (this.busy) return;
    if (this.refuseStale()) return;
    const analysis = analyzeHtmlCode(code);
    if (!analysis.ok) {
      this.set({
        inputError: { message: analysis.errors[0] ?? "Invalid HTML." },
      });
      return;
    }
    this.set({
      inputError: undefined,
      failure: undefined,
      completed: undefined,
    });
    await this.select({ kind: "html", name: "Pasted HTML", html: code });
  }

  /** A stale bundle can mismatch the main thread; refuse to import with it. */
  private refuseStale() {
    if (!this.state.stale) return false;
    this.set({
      inputError: {
        message: "SnowyShot's files are out of date.",
        hint: "Close the plugin and run it again from the Plugins menu to load the latest build.",
      },
    });
    return true;
  }

  private async select(held: Held) {
    this.held = held;
    // Validation is finished; the import itself starts (or waits) from idle.
    this.phase("idle");
    const { prefs } = this.state;
    if (held.kind === "zip" && held.project) {
      const pages = held.project.pages;
      if (pages.length > 1) {
        // Never guess between several entry pages: the user chooses.
        this.phase("idle");
        this.set({
          pending: {
            kind: "zip",
            name: held.name,
            pages: pages.map((path) => ({
              path,
              selected: path === "index.html",
            })),
          },
        });
        return;
      }
    }
    if (!prefs.autoImport) {
      await this.review(held);
      return;
    }
    await this.run();
  }

  setPageSelected(path: string, selected: boolean) {
    const pending = this.state.pending;
    if (!pending?.pages) return;
    this.set({
      pending: {
        ...pending,
        pages: pending.pages.map((p) =>
          p.path === path ? { ...p, selected } : p,
        ),
      },
    });
  }

  /** Continues from the page chooser or review screen. */
  async confirmPending() {
    const pending = this.state.pending;
    if (!pending || !this.held) return;
    if (this.held.kind === "zip" && pending.pages) {
      if (!pending.pages.some((p) => p.selected)) return;
      if (!this.state.prefs.autoImport && !pending.previewDoc) {
        await this.review(
          this.held,
          pending.pages.filter((p) => p.selected).map((p) => p.path),
        );
        return;
      }
    }
    await this.run(pending.pages?.filter((p) => p.selected).map((p) => p.path));
  }

  clearPending() {
    this.held = undefined;
    this.set({ pending: undefined, phase: "idle", inputError: undefined });
  }

  /** Builds a live preview (script-disabled) for the review screen. */
  private async review(held: Held, pagePaths?: string[]) {
    this.phase("preparing", "reading");
    try {
      const pageList = this.pagesFor(held, pagePaths);
      const first = pageList[0];
      if (!first) throw new InputError("There is nothing to preview.");
      const [viewport] = viewportsFor(this.state.prefs);
      const warnings: string[] = [];
      const prepared = prepareDocument(first.html, {
        entry: first.entry,
        resolver: first.resolver,
        scheme: this.state.prefs.colorScheme,
        width: viewport?.width ?? 1440,
        height: viewport?.height ?? 900,
        warn: (m) => warnings.push(m),
      });
      this.phase("idle");
      this.set({
        pending: {
          kind: held.kind,
          name: held.name,
          pages: pagePaths ? this.state.pending?.pages : undefined,
          previewDoc: prepared.srcdoc,
          previewWidth: viewport?.width ?? 1440,
          previewHeight: viewport?.height ?? 900,
          warnings: [...new Set(warnings)],
        },
      });
    } catch (error) {
      this.phase("idle");
      this.set({ pending: undefined, inputError: describeError(error) });
    }
  }

  private pagesFor(held: Held, paths?: string[]): PageInput[] {
    if (held.kind === "html" && held.html !== undefined)
      return [
        {
          name: held.name,
          html: held.html,
          entry: "index.html",
          resolver: emptyResolver,
        },
      ];
    if (held.kind === "zip" && held.project) {
      const resolver = createProjectResolver(held.project);
      const selected = paths ?? [held.project.pages[0] ?? ""];
      return selected.flatMap((path) => {
        const bytes = held.project?.files.get(path);
        return bytes
          ? [
              {
                name: path.split("/").pop() ?? path,
                html: decodeHtml(bytes),
                entry: path,
                resolver,
              },
            ]
          : [];
      });
    }
    return [];
  }

  // ---- import -----------------------------------------------------------

  async run(pagePaths?: string[]) {
    const held = this.held;
    if (!held || this.busy) return;
    const prefs = this.state.prefs;
    this.abort = new AbortController();
    const { signal } = this.abort;
    this.started = performance.now();
    this.pipelineWarnings = [];
    this.incomplete = [];
    this.resetProgress();
    this.diag = emptyDiagnostics(buildId);
    this.diag.input = {
      kind: held.kind,
      bytes: held.file?.size ?? held.html?.length,
    };
    const warnings = new Set<string>();
    this.set({
      source: held.name,
      startedAt: this.started,
      lastMainAt: this.started,
      pending: undefined,
      failure: undefined,
      completed: undefined,
      inputError: undefined,
      diagnostics: undefined,
    });
    this.phase("preparing", "reading");
    try {
      let bundle: NativeBundle;
      if (held.kind === "snowyshot" && held.file) {
        this.phase("converting", "converting");
        const archive = await readSnowyShotArchive(held.file);
        archive.warnings.forEach((w) => warnings.add(w));
        bundle = archive.bundle;
        this.viewports = 1;
      } else {
        const pages = this.pagesFor(held, pagePaths);
        if (!pages.length) throw new InputError("There is nothing to import.");
        const viewports = viewportsFor(prefs);
        this.diag.viewports = viewports.map((v) => ({
          label: v.label,
          width: v.width,
          height: v.height,
        }));
        const total = pages.length * viewports.length;
        const results: PageResult[] = [];
        let index = 0;
        for (const page of pages) {
          for (const viewport of viewports) {
            signal.throwIfAborted();
            const base = (index / total) * 100;
            const span = 100 / total;
            this.phase("rendering", "rendering");
            const result = await convertPage(page, viewport, {
              scheme: prefs.colorScheme,
              autoLayout: prefs.autoLayout,
              signal,
              warn: (m) => warnings.add(m),
              bundledFont: this.bundledFont,
              frameScript: this.frameScript,
              host: this.host(),
              progress: (_stage, percent) => {
                // One 0-100 scale across all pages and viewports. The first
                // 30% is rendering, the rest is analysis and conversion.
                const overall = base + (percent / 100) * span;
                if (overall < 30) {
                  this.set({ phase: "rendering" });
                  this.report("rendering", {
                    done: Math.round(overall),
                    total: 30,
                  });
                } else {
                  this.set({ phase: "converting" });
                  this.report("converting", {
                    done: Math.round(overall - 30),
                    total: 70,
                  });
                }
              },
            });
            result.engineWarnings.forEach((w) => warnings.add(w));
            this.noteScripts(result, warnings);
            results.push(result);
            index++;
          }
        }
        this.viewports = viewports.length;
        bundle = mergeBundles(
          results.map((r) => r.bundle),
          results[0]?.title ?? "Webpage",
        );
        this.diag.render = {
          sourceElements: results.reduce((n, r) => n + r.sourceElements, 0),
          renderedElements: results.reduce((n, r) => n + r.elements, 0),
        };
      }
      this.diag.snowyshot.scene = bundle.scene.version;
      this.diag.scene = {
        nodes: bundle.nodes.length,
        assets: bundle.assets.length,
        assetBytes: bundle.assets.reduce((n, a) => n + a.bytes.length, 0),
      };
      this.pipelineWarnings = [...warnings].slice(0, 100);
      signal.throwIfAborted();
      await this.transfer(bundle, held.name, prefs);
    } catch (error) {
      if (signal.aborted) {
        if (!this.job) {
          this.set({
            phase: "cancelled",
            step: undefined,
            progress: undefined,
            overall: undefined,
            diagnostics: this.conclude("cancelled"),
          });
        }
        return;
      }
      const step = this.state.step;
      const described = describeError(error);
      this.job = undefined;
      const diagnostics = this.conclude("failed", {
        message: described.message,
        detail: described.detail,
      });
      this.set({
        phase: "failed",
        step: undefined,
        progress: undefined,
        overall: undefined,
        diagnostics,
        failure: { ...described, step },
      });
    } finally {
      this.abort = undefined;
    }
  }

  /** Records what the page's scripts would have done and whether that matters. */
  private noteScripts(result: PageResult, warnings: Set<string>) {
    const { scripts } = result;
    const previous = this.diag.scripts;
    this.diag.scripts = {
      scripts: (previous?.scripts ?? 0) + scripts.scripts,
      external: (previous?.external ?? 0) + scripts.external,
      buildsDom: (previous?.buildsDom ?? false) || scripts.buildsDom,
      templates: (previous?.templates ?? 0) + scripts.templates,
      noscripts: (previous?.noscripts ?? 0) + scripts.noscripts,
      scriptDependent:
        (previous?.scriptDependent ?? false) || result.scriptDependent,
    };
    if (!result.scriptDependent) return;
    const where = scripts.emptyMounts.slice(0, 3).join(", ");
    const reason = `This page appears to build part of its layout with JavaScript${
      where ? ` (${where} start empty)` : ""
    }. SnowyShot does not run page scripts, so those areas may be empty.`;
    if (!this.incomplete.includes(reason)) this.incomplete.push(reason);
    warnings.add(reason);
  }

  private async transfer(
    bundle: NativeBundle,
    source: string,
    prefs: Preferences,
  ) {
    const job = uid();
    this.job = job;
    this.diag.job = job;
    this.phase("transferring", "transferring");
    const { scene, nodes, assets } = bundle;
    this.transport.send({
      type: "import.begin",
      job,
      scene,
      source,
      options: {
        colorStyles: prefs.colorStyles,
        textStyles: prefs.textStyles,
        variables: prefs.variables,
        components: prefs.components,
        scriptFallback: prefs.scriptFallback,
        fontMap: prefs.fontMap,
        closeAfterImport: prefs.closeAfterImport,
      },
    });
    const chunks = Math.ceil(nodes.length / maxChunkNodes);
    const total = chunks + assets.length;
    let sent = 0;
    const signal = this.abort?.signal;
    for (let offset = 0; offset < nodes.length; offset += maxChunkNodes) {
      if (signal?.aborted || this.job !== job) return;
      this.transport.send({
        type: "import.nodes",
        job,
        offset,
        nodes: nodes.slice(offset, offset + maxChunkNodes),
      });
      this.report("transferring", { done: ++sent, total });
      await new Promise((r) => setTimeout(r));
    }
    for (const asset of assets) {
      if (signal?.aborted || this.job !== job) return;
      // Each image is sent as its own binary message, never as Base64 text.
      this.transport.send({
        type: "import.asset",
        job,
        id: asset.id,
        bytes: asset.bytes,
      });
      this.report("transferring", { done: ++sent, total });
      await new Promise((r) => setTimeout(r));
    }
    if (signal?.aborted || this.job !== job) return;
    // The transfer's counts belong to the transfer: the next step starts with
    // none, so a full transfer bar can never be mistaken for import progress.
    this.set({ phase: "inserting", lastMainAt: performance.now() });
    this.report("starting");
    this.transport.send({ type: "import.commit", job });
  }

  cancel() {
    if (!this.busy) return;
    this.abort?.abort(new DOMException("Cancelled", "AbortError"));
    const job = this.job;
    if (job) {
      this.transport.send({ type: "import.cancel", job });
      this.report("cancelling");
      // Cancel always has a way out. If the main thread does not answer in
      // time, the UI stops waiting; anything it sends later for this job is ignored.
      clearTimeout(this.cancelTimer);
      this.cancelTimer = setTimeout(() => {
        if (this.job !== job) return;
        this.finishJob();
        this.set({
          phase: "cancelled",
          step: undefined,
          progress: undefined,
          overall: undefined,
          diagnostics: this.conclude("cancelled"),
        });
      }, cancelGraceMs);
    } else {
      this.set({
        phase: "cancelled",
        step: undefined,
        progress: undefined,
        overall: undefined,
        diagnostics: this.conclude("cancelled"),
      });
    }
  }

  reset() {
    this.held = undefined;
    this.finishJob();
    this.resetProgress();
    this.set({
      phase: "idle",
      pending: undefined,
      failure: undefined,
      completed: undefined,
      inputError: undefined,
      diagnostics: undefined,
      reportOpen: false,
    });
  }

  retry() {
    if (!this.held) return this.reset();
    this.set({ failure: undefined });
    void this.run();
  }

  selectImported() {
    const ids = this.state.completed?.summary.rootIds;
    if (ids?.length) this.transport.send({ type: "import.select", ids });
  }

  savePrefs() {
    this.transport.send({ type: "prefs.save", prefs: this.state.prefs });
  }

  requestFonts() {
    this.transport.send({ type: "fonts.list" });
  }
}
