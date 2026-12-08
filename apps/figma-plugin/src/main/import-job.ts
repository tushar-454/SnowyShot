import {
  validateNativeTree,
  type NativeBundle,
  type NativeNode,
} from "@snowyshot/engine/native";
import {
  clampSummary,
  type ImportOptions,
  type ImportStage,
  type MainMessage,
  type UiMessage,
} from "../shared/messages";
import { createGate } from "../shared/async";
import { FontManager } from "../importer/font-manager";
import { ImportCancelled, importNative } from "../importer/native-importer";
import { Tracker } from "../importer/rollback";

type Begin = Extract<UiMessage, { type: "import.begin" }>;
type Nodes = Extract<UiMessage, { type: "import.nodes" }>;
type Asset = Extract<UiMessage, { type: "import.asset" }>;

/**
 * Waiting limits for the main thread. Figma's async calls cannot be cancelled
 * and document no timeout, so each wait is bounded by us. The stall limit is
 * an inactivity limit: it restarts on every real progress report, so a large
 * import that keeps moving is never cut off.
 */
export interface ImportPolicy {
  /** No progress at all for this long fails the import. */
  stallMs: number;
  fontListMs: number;
  fontLoadMs: number;
  vectorMs: number;
  fontConcurrency: number;
}

const defaultImportPolicy: ImportPolicy = {
  stallMs: 60_000,
  fontListMs: 15_000,
  fontLoadMs: 12_000,
  vectorMs: 20_000,
  fontConcurrency: 4,
};

/**
 * RECEIVING -> RUNNING -> COMPLETED | FAILED | CANCELLED. A job reaches one
 * terminal state exactly once; every later event for it is ignored.
 */
type State = "RECEIVING" | "RUNNING" | "COMPLETED" | "FAILED" | "CANCELLED";

interface Job {
  id: string;
  scene: Begin["scene"];
  options: ImportOptions;
  nodes: NativeNode[];
  assets: Map<
    number,
    {
      mime: Begin["scene"]["assets"][number]["mime"];
      size: number;
      bytes?: Uint8Array;
    }
  >;
  state: State;
  /** True once Cancel was requested, even if the importer is still unwinding. */
  cancelled: boolean;
  stage: ImportStage | "starting";
  tracker: Tracker | undefined;
  watchdog: ReturnType<typeof setTimeout> | undefined;
  /** Resolved to stop waiting for the importer when the job is abandoned. */
  abandon: ReturnType<typeof createGate>;
}

const terminalStates: State[] = ["COMPLETED", "FAILED", "CANCELLED"];

const stageLabel: Record<Job["stage"], string> = {
  starting: "starting",
  preparing: "preparing the import",
  fonts: "loading fonts",
  images: "adding images",
  layers: "creating layers",
  styles: "creating styles",
  finishing: "finishing",
};

const yieldToHost = () =>
  new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * One import at a time. The UI streams the scene in chunks; the job validates
 * ordering and sizes, then runs the importer on commit.
 */
export class ImportSession {
  private job: Job | undefined;
  closeWhenDone = false;
  private readonly policy: ImportPolicy;

  constructor(
    private readonly api: PluginAPI,
    private readonly send: (message: MainMessage) => void,
    policy: Partial<ImportPolicy> = {},
  ) {
    this.policy = { ...defaultImportPolicy, ...policy };
  }

  begin(message: Begin) {
    if (this.job?.state === "RUNNING") {
      this.send({
        type: "import.failed",
        job: message.job,
        message: "Another import is already running.",
        rolledBack: false,
      });
      return;
    }
    this.job = {
      id: message.job,
      scene: message.scene,
      options: message.options,
      nodes: [],
      assets: new Map(
        message.scene.assets.map((a) => [a.id, { mime: a.mime, size: a.size }]),
      ),
      state: "RECEIVING",
      cancelled: false,
      stage: "starting",
      tracker: undefined,
      watchdog: undefined,
      abandon: createGate(),
    };
    this.send({ type: "import.accepted", job: message.job });
  }

  private current(id: string) {
    const job = this.job;
    return job && job.id === id && !terminalStates.includes(job.state)
      ? job
      : undefined;
  }

  nodes(message: Nodes) {
    const job = this.current(message.job);
    if (!job || job.state !== "RECEIVING") return;
    // Chunks must arrive in order and never exceed the declared count.
    if (
      message.offset !== job.nodes.length ||
      job.nodes.length + message.nodes.length > job.scene.count
    ) {
      this.fail(job, "The design data arrived out of order.");
      return;
    }
    job.nodes.push(...message.nodes);
  }

  asset(message: Asset) {
    const job = this.current(message.job);
    if (!job || job.state !== "RECEIVING") return;
    const declared = job.assets.get(message.id);
    if (!declared || declared.bytes || message.bytes.length !== declared.size) {
      this.fail(
        job,
        "An image in the design data did not match its description.",
      );
      return;
    }
    declared.bytes = message.bytes;
  }

  /**
   * Cancel is authoritative. The terminal message is sent now, whatever the
   * importer is awaiting; its own work is rolled back and anything it
   * produces later is discarded.
   */
  cancel(id: string) {
    const job = this.current(id);
    if (!job) return;
    job.cancelled = true;
    const running = job.state === "RUNNING";
    const rolledBack = running ? this.rollback(job) : false;
    this.finish(job, "CANCELLED", {
      type: "import.cancelled",
      job: id,
      rolledBack,
    });
    job.abandon.trip();
  }

  async commit(id: string) {
    const job = this.current(id);
    if (!job || job.state !== "RECEIVING") return;
    if (job.cancelled) return;
    try {
      const assets: NativeBundle["assets"] = [];
      for (const [assetId, entry] of job.assets) {
        if (!entry.bytes) throw new Error("The design data is incomplete.");
        assets.push({ id: assetId, mime: entry.mime, bytes: entry.bytes });
      }
      validateNativeTree(job.scene, job.nodes);
      const bundle: NativeBundle = {
        scene: job.scene,
        nodes: job.nodes,
        assets,
      };
      job.state = "RUNNING";
      job.tracker = new Tracker();
      const stopped = () => job.cancelled || terminalStates.includes(job.state);
      const fonts = new FontManager(
        this.api,
        job.options.fontMap,
        job.options.scriptFallback,
        {
          listMs: this.policy.fontListMs,
          loadMs: this.policy.fontLoadMs,
          concurrency: this.policy.fontConcurrency,
        },
      );
      this.touch(job);
      this.send({
        type: "import.progress",
        job: id,
        stage: "preparing",
        done: 0,
        total: 0,
      });
      const run = importNative(
        { api: this.api, fonts, tracker: job.tracker },
        bundle,
        job.options,
        {
          progress: (stage, done, total) => {
            if (stopped()) return;
            job.stage = stage;
            this.touch(job);
            this.send({ type: "import.progress", job: id, stage, done, total });
          },
          isCancelled: stopped,
          yieldToHost,
          vectorMs: this.policy.vectorMs,
        },
      ).then(
        (result) => ({ kind: "done" as const, result }),
        (error: unknown) => ({ kind: "error" as const, error }),
      );
      const outcome = await Promise.race([
        run,
        job.abandon.promise.then(() => ({ kind: "abandoned" as const })),
      ]);
      // Cancel or the watchdog already ended this job; a late result is dropped.
      if (outcome.kind === "abandoned" || terminalStates.includes(job.state))
        return;
      if (outcome.kind === "done") {
        this.closeWhenDone = job.options.closeAfterImport;
        this.finish(job, "COMPLETED", {
          type: "import.done",
          job: id,
          summary: clampSummary(outcome.result.summary),
        });
        return;
      }
      this.rollback(job);
      if (outcome.error instanceof ImportCancelled) {
        this.finish(job, "CANCELLED", {
          type: "import.cancelled",
          job: id,
          rolledBack: true,
        });
        return;
      }
      this.failRolledBack(job, outcome.error);
    } catch (error) {
      if (!terminalStates.includes(job.state)) {
        this.rollback(job);
        this.failRolledBack(job, error);
      }
    }
  }

  private failRolledBack(job: Job, error: unknown) {
    const text = error instanceof Error ? error.message : String(error);
    this.finish(job, "FAILED", {
      type: "import.failed",
      job: job.id,
      message:
        "The design could not be added to Figma. Any partial output was removed.",
      detail: text.slice(0, 1800),
      rolledBack: true,
    });
  }

  private untouch(job: Job) {
    if (job.watchdog !== undefined) clearTimeout(job.watchdog);
    job.watchdog = undefined;
  }

  /** Restarts the inactivity timer. Real progress is the only thing that does. */
  private touch(job: Job) {
    this.untouch(job);
    job.watchdog = setTimeout(() => this.stall(job), this.policy.stallMs);
  }

  private stall(job: Job) {
    if (terminalStates.includes(job.state)) return;
    const stage = stageLabel[job.stage];
    const rolledBack = this.rollback(job);
    this.finish(job, "FAILED", {
      type: "import.failed",
      job: job.id,
      message: `Figma stopped responding while ${stage}. Nothing was imported.`,
      detail: `No progress for ${Math.round(this.policy.stallMs / 1000)} s during the "${job.stage}" stage. Figma's own API calls cannot be cancelled, so the import was abandoned and its output removed.`,
      rolledBack,
    });
    job.abandon.trip();
  }

  /** Removes everything this job created. Safe to call more than once. */
  private rollback(job: Job) {
    try {
      job.tracker?.rollback();
      return true;
    } catch {
      return false;
    }
  }

  private finish(
    job: Job,
    state: Extract<State, "COMPLETED" | "FAILED" | "CANCELLED">,
    message: MainMessage,
  ) {
    if (terminalStates.includes(job.state)) return;
    job.state = state;
    this.untouch(job);
    if (this.job === job) this.job = undefined;
    this.send(message);
  }

  private fail(job: Job, message: string) {
    this.finish(job, "FAILED", {
      type: "import.failed",
      job: job.id,
      message,
      rolledBack: false,
    });
  }

  /** The plugin is closing: do not leave a half-finished import behind. */
  dispose() {
    const job = this.job;
    if (!job) return;
    job.cancelled = true;
    if (job.state === "RUNNING") this.rollback(job);
    this.untouch(job);
    job.abandon.trip();
  }
}
