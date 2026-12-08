import {
  validateNativeTree,
  type NativeBundle,
  type NativeNode,
} from "@snowyshot/engine/native";
import type { ImportOptions, MainMessage, UiMessage } from "../shared/messages";
import { FontManager } from "../importer/font-manager";
import { ImportCancelled, importNative } from "../importer/native-importer";

type Begin = Extract<UiMessage, { type: "import.begin" }>;
type Nodes = Extract<UiMessage, { type: "import.nodes" }>;
type Asset = Extract<UiMessage, { type: "import.asset" }>;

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
  cancelled: boolean;
  running: boolean;
}

const yieldToHost = () =>
  new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * One import at a time. The UI streams the scene in chunks; the job validates
 * ordering and sizes, then runs the importer on commit.
 */
export class ImportSession {
  private job: Job | undefined;
  closeWhenDone = false;

  constructor(
    private readonly api: PluginAPI,
    private readonly send: (message: MainMessage) => void,
  ) {}

  begin(message: Begin) {
    if (this.job?.running) {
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
      cancelled: false,
      running: false,
    };
    this.send({ type: "import.accepted", job: message.job });
  }

  private current(id: string) {
    return this.job && this.job.id === id ? this.job : undefined;
  }

  nodes(message: Nodes) {
    const job = this.current(message.job);
    if (!job || job.running) return;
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
    if (!job || job.running) return;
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

  cancel(id: string) {
    const job = this.current(id);
    if (!job) return;
    job.cancelled = true;
    if (!job.running) {
      this.job = undefined;
      this.send({ type: "import.cancelled", job: id, rolledBack: false });
    }
  }

  async commit(id: string) {
    const job = this.current(id);
    if (!job || job.running) return;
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
      job.running = true;
      const fonts = new FontManager(
        this.api,
        job.options.fontMap,
        job.options.scriptFallback,
      );
      const result = await importNative(
        { api: this.api, fonts },
        bundle,
        job.options,
        {
          progress: (stage, done, total) =>
            this.send({ type: "import.progress", job: id, stage, done, total }),
          isCancelled: () => job.cancelled,
          yieldToHost,
        },
      );
      this.closeWhenDone = job.options.closeAfterImport;
      this.send({ type: "import.done", job: id, summary: result.summary });
    } catch (error) {
      if (error instanceof ImportCancelled) {
        this.send({ type: "import.cancelled", job: id, rolledBack: true });
      } else {
        const text = error instanceof Error ? error.message : String(error);
        this.send({
          type: "import.failed",
          job: id,
          message:
            "The design could not be added to Figma. Any partial output was removed.",
          detail: text.slice(0, 1800),
          rolledBack: true,
        });
      }
    } finally {
      this.job = undefined;
    }
  }

  private fail(job: Job, message: string) {
    this.job = undefined;
    this.send({
      type: "import.failed",
      job: job.id,
      message,
      rolledBack: false,
    });
  }

  dispose() {
    if (this.job) this.job.cancelled = true;
  }
}
