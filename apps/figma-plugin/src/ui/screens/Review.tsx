import { TriangleAlert } from "lucide-react";
import { useController } from "../context";
import { Button, Notice } from "../primitives";
import { useStore } from "../store";

const FRAME = 372;

/** Optional review step (automatic import off): a live, script-free preview. */
export function Review() {
  const controller = useController();
  const pending = useStore((s) => s.pending);
  const prefs = useStore((s) => s.prefs);
  if (!pending?.previewDoc) return null;
  const width = pending.previewWidth ?? 1440;
  const height = pending.previewHeight ?? 900;
  const scale = Math.min(1, FRAME / width);
  const warnings = pending.warnings ?? [];
  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div>
        <h2 className="text-[13px] font-semibold">Review before importing</h2>
        <p
          className="mt-0.5 truncate text-[11px] text-[var(--sn-text-2)]"
          title={pending.name}
        >
          {pending.name} · {width}px
        </p>
      </div>
      <div
        className="overflow-hidden rounded-lg border border-[var(--sn-border-strong)] bg-white"
        style={{ width: FRAME, height: Math.round(height * scale) }}
      >
        <iframe
          title="Page preview"
          sandbox=""
          srcDoc={pending.previewDoc}
          tabIndex={-1}
          style={{
            width,
            height,
            border: 0,
            transform: `scale(${scale})`,
            transformOrigin: "0 0",
            pointerEvents: "none",
          }}
        />
      </div>
      <p className="text-[11px] leading-4 text-[var(--sn-text-3)]">
        Preview of the first screen. The full page height is imported.
      </p>
      {warnings.length > 0 && (
        <Notice
          tone="warning"
          icon={<TriangleAlert size={13} aria-hidden="true" />}
        >
          {warnings.length} note{warnings.length === 1 ? "" : "s"}:{" "}
          {warnings[0]}
        </Notice>
      )}
      <div className="mt-auto flex gap-2">
        <Button variant="secondary" onClick={() => controller.clearPending()}>
          Cancel
        </Button>
        <Button
          variant="primary"
          className="flex-1"
          onClick={() =>
            void controller.run(
              prefs.autoImport
                ? undefined
                : pending.pages?.filter((p) => p.selected).map((p) => p.path),
            )
          }
        >
          Import to Figma
        </Button>
      </div>
    </div>
  );
}
