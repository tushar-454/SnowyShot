import { CheckCircle2, ChevronDown, TriangleAlert } from "lucide-react";
import { useController } from "../context";
import { CopyDiagnostics } from "../components/CopyDiagnostics";
import { Button, Notice } from "../primitives";
import { useStore } from "../store";

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-lg bg-[var(--sn-bg-2)] px-2.5 py-2">
      <dd className="text-[15px] leading-5 font-semibold tabular-nums">
        {value}
      </dd>
      <dt className="text-[11px] text-[var(--sn-text-3)]">{label}</dt>
    </div>
  );
}

export function Done() {
  const controller = useController();
  const completed = useStore((s) => s.completed);
  const reportOpen = useStore((s) => s.reportOpen);
  const set = useStore((s) => s.set);
  if (!completed) return null;
  const { summary, durationMs } = completed;
  const warnings = [
    ...new Set([...completed.pipelineWarnings, ...summary.warnings]),
  ];
  const missing = summary.substitutions.filter((s) => s.reason === "missing");
  const issues = warnings.length + missing.length;
  const incomplete = completed.incomplete;
  const seconds =
    durationMs < 1000
      ? `${durationMs} ms`
      : `${(durationMs / 1000).toFixed(1)} s`;
  return (
    <div className="sn-enter flex min-h-full flex-col gap-3">
      <div className="flex items-start gap-2.5">
        {incomplete.length ? (
          <TriangleAlert
            size={18}
            className="mt-0.5 shrink-0 text-[var(--sn-warning)]"
            aria-hidden="true"
          />
        ) : (
          <CheckCircle2
            size={18}
            className="mt-0.5 shrink-0 text-[var(--sn-success)]"
            aria-hidden="true"
          />
        )}
        <div className="min-w-0">
          <h2 className="text-[13px] font-semibold">
            {incomplete.length
              ? "Added, but it may be incomplete"
              : "Added to the canvas"}
          </h2>
          <p
            className="truncate text-[11px] text-[var(--sn-text-2)]"
            title={completed.source}
          >
            {completed.source}
            {!summary.focused && ` · on page “${summary.page}”`}
          </p>
        </div>
      </div>
      {incomplete.length > 0 && (
        <Notice
          tone="warning"
          icon={<TriangleAlert size={14} aria-hidden="true" />}
        >
          <ul className="space-y-1">
            {incomplete.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        </Notice>
      )}
      <dl className="grid grid-cols-3 gap-1.5">
        <Stat
          label={summary.rootIds.length === 1 ? "Frame" : "Frames"}
          value={summary.rootIds.length}
        />
        <Stat label="Layers" value={summary.layers} />
        <Stat label="Text layers" value={summary.texts} />
        <Stat label="Images" value={summary.images} />
        <Stat label="Time" value={seconds} />
        <Stat label={issues === 1 ? "Warning" : "Warnings"} value={issues} />
      </dl>
      {issues > 0 && (
        <div className="shrink-0 rounded-lg border border-[var(--sn-border)]">
          <button
            type="button"
            aria-expanded={reportOpen}
            onClick={() => set({ reportOpen: !reportOpen })}
            className="flex h-8 w-full items-center gap-2 px-2.5 text-[12px] text-[var(--sn-text-2)] hover:text-[var(--sn-text)]"
          >
            <TriangleAlert
              size={13}
              className="text-[var(--sn-warning)]"
              aria-hidden="true"
            />
            View conversion report
            <ChevronDown
              size={14}
              className={`ml-auto transition-transform ${reportOpen ? "rotate-180" : ""}`}
              aria-hidden="true"
            />
          </button>
          {reportOpen && (
            <div className="sn-scroll max-h-[148px] overflow-y-auto border-t border-[var(--sn-border)] px-2.5 py-2 text-[11px] leading-4">
              {missing.length > 0 && (
                <div className="mb-2">
                  <p className="mb-1 font-medium">Fonts replaced</p>
                  <ul className="space-y-0.5 text-[var(--sn-text-2)]">
                    {missing.slice(0, 20).map((m) => (
                      <li key={`${m.from}>${m.to}`} className="break-words">
                        {m.from} → {m.to}
                      </li>
                    ))}
                  </ul>
                  <p className="mt-1 text-[var(--sn-text-3)]">
                    Map fonts under Advanced settings, then import again.
                  </p>
                </div>
              )}
              {warnings.length > 0 && (
                <div>
                  <p className="mb-1 font-medium">Notes</p>
                  <ul className="space-y-0.5 text-[var(--sn-text-2)]">
                    {warnings.slice(0, 40).map((w) => (
                      <li key={w} className="break-words">
                        {w}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      )}
      <CopyDiagnostics className="self-start" />
      <div className="mt-auto flex gap-2">
        <Button variant="secondary" onClick={() => controller.selectImported()}>
          Select design
        </Button>
        <Button
          variant="primary"
          className="flex-1"
          onClick={() => controller.reset()}
        >
          Import another
        </Button>
      </div>
    </div>
  );
}
