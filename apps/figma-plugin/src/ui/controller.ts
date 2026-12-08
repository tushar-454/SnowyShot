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
  private viewports = 1;
  private unsubscribe: (() => void) | undefined;

  constructor(
    private readonly transport: Transport,
    private readonly bundledFont: FontLoader,
    /** Source of the trusted frame bundle injected into the render frame. */
    private readonly frameScript: string,
    private readonly host: () => HTMLElement = () => document.body,
  ) {}

  start() {
    this.unsubscribe = this.transport.subscribe((m) => this.onMain(m));
    this.transport.send({ type: "ui.ready" });
  }

  stop() {
    this.unsubscribe?.();
  }

  private set = useStore.getState().set;
  private get state() {
    return useStore.getState();
  }
  private phase(phase: Phase, stage?: string) {
    this.set({ phase, ...(stage !== undefined ? { stage } : {}) });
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
          prefs: message.prefs,
          theme: message.theme ?? this.state.theme,
        });
        return;
      case "fonts.list":
        this.set({ fonts: message.families });
        return;
      case "import.progress":
        if (message.job !== this.job) return;
        this.set({
          phase: "inserting",
          stage: message.stage,
          progress: { done: message.done, total: message.total },
        });
        return;
      case "import.done":
        if (message.job !== this.job) return;
        this.job = undefined;
        this.set({
          phase: "completed",
          progress: undefined,
          completed: {
            summary: message.summary,
            source: this.state.source,
            durationMs: Math.round(performance.now() - this.started),
            pipelineWarnings: this.pipelineWarnings,
            viewports: this.viewports,
          },
        });
        return;
      case "import.failed":
        if (message.job !== this.job) return;
        this.job = undefined;
        this.set({
          phase: "failed",
          progress: undefined,
          failure: {
            message: message.message,
            detail: message.detail,
            rolledBack: message.rolledBack,
          },
        });
        return;
      case "import.cancelled":
        if (message.job !== this.job) return;
        this.job = undefined;
        this.set({ phase: "cancelled", progress: undefined });
        return;
      case "import.accepted":
        return;
    }
  }

  // ---- source selection -------------------------------------------------

  /** Handles files from the picker or drag and drop. */
  async handleFiles(files: readonly File[]) {
    if (this.busy) return;
    const file = files[0];
    if (!file) return;
    this.set({
      inputError: undefined,
      failure: undefined,
      completed: undefined,
    });
    this.phase("validating", "Reading file");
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
    this.phase("preparing", "Preparing preview");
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
    const warnings = new Set<string>();
    this.set({
      source: held.name,
      pending: undefined,
      failure: undefined,
      completed: undefined,
      inputError: undefined,
      progress: undefined,
    });
    this.phase("preparing", "Reading HTML");
    try {
      let bundle: NativeBundle;
      if (held.kind === "snowyshot" && held.file) {
        this.phase("converting", "Reading archive");
        const archive = await readSnowyShotArchive(held.file);
        archive.warnings.forEach((w) => warnings.add(w));
        bundle = archive.bundle;
        this.viewports = 1;
      } else {
        const pages = this.pagesFor(held, pagePaths);
        if (!pages.length) throw new InputError("There is nothing to import.");
        const viewports = viewportsFor(prefs);
        const total = pages.length * viewports.length;
        const results: PageResult[] = [];
        let index = 0;
        for (const page of pages) {
          for (const viewport of viewports) {
            signal.throwIfAborted();
            const base = (index / total) * 100;
            const span = 100 / total;
            this.phase("rendering", "Rendering page");
            const result = await convertPage(page, viewport, {
              scheme: prefs.colorScheme,
              autoLayout: prefs.autoLayout,
              signal,
              warn: (m) => warnings.add(m),
              bundledFont: this.bundledFont,
              frameScript: this.frameScript,
              host: this.host(),
              progress: (stage, percent) => {
                this.set({
                  phase: percent < 30 ? "rendering" : "converting",
                  stage,
                  progress: {
                    done: Math.round(base + (percent / 100) * span),
                    total: 100,
                  },
                });
              },
            });
            result.engineWarnings.forEach((w) => warnings.add(w));
            results.push(result);
            index++;
          }
        }
        this.viewports = viewports.length;
        bundle = mergeBundles(
          results.map((r) => r.bundle),
          results[0]?.title ?? "Webpage",
        );
      }
      this.pipelineWarnings = [...warnings].slice(0, 100);
      signal.throwIfAborted();
      await this.transfer(bundle, held.name, prefs);
    } catch (error) {
      if (signal.aborted) {
        if (!this.job) this.phase("cancelled");
        return;
      }
      this.job = undefined;
      this.phase("failed");
      this.set({ failure: describeError(error), progress: undefined });
    } finally {
      this.abort = undefined;
    }
  }

  private async transfer(
    bundle: NativeBundle,
    source: string,
    prefs: Preferences,
  ) {
    const job = uid();
    this.job = job;
    this.phase("transferring", "Sending to Figma");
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
      this.set({ progress: { done: ++sent, total } });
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
      this.set({ progress: { done: ++sent, total } });
      await new Promise((r) => setTimeout(r));
    }
    if (signal?.aborted || this.job !== job) return;
    this.phase("inserting", "preparing");
    this.transport.send({ type: "import.commit", job });
  }

  cancel() {
    if (!this.busy) return;
    this.abort?.abort(new DOMException("Cancelled", "AbortError"));
    if (this.job) {
      this.transport.send({ type: "import.cancel", job: this.job });
      this.set({ stage: "Cancelling" });
    } else {
      this.phase("cancelled");
      this.set({ progress: undefined });
    }
  }

  reset() {
    this.held = undefined;
    this.set({
      phase: "idle",
      pending: undefined,
      failure: undefined,
      completed: undefined,
      inputError: undefined,
      progress: undefined,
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
