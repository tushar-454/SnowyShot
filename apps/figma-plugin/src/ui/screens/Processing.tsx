import { Check, Loader2 } from "lucide-react";
import { useController } from "../context";
import { Button } from "../primitives";
import { useStore, type Phase } from "../store";

const steps = [
  { id: "read", label: "Reading file" },
  { id: "render", label: "Rendering page" },
  { id: "analyze", label: "Analyzing layout" },
  { id: "build", label: "Building design layers" },
  { id: "send", label: "Sending to Figma" },
  { id: "fonts", label: "Loading Figma fonts" },
  { id: "layers", label: "Creating native layers" },
  { id: "finish", label: "Finishing import" },
] as const;

export function activeStep(phase: Phase, stage: string): number {
  switch (phase) {
    case "validating":
    case "preparing":
      return 0;
    case "rendering":
      return 1;
    case "converting":
      if (/^(Reading archive)/.test(stage)) return 3;
      if (/Extracting|Analyzing/.test(stage)) return 2;
      return 3;
    case "transferring":
      return 4;
    case "inserting":
      if (stage === "fonts" || stage === "images") return 5;
      if (stage === "layers" || stage === "styles") return 6;
      if (stage === "finishing") return 7;
      return 5;
    default:
      return 0;
  }
}

export function Processing() {
  const controller = useController();
  const { phase, stage, progress, source } = useStore();
  const current = activeStep(phase, stage);
  const percent =
    progress && progress.total > 0
      ? Math.min(100, Math.round((progress.done / progress.total) * 100))
      : undefined;
  const cancelling = stage === "Cancelling";
  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <div>
        <p className="text-[11px] text-[var(--sn-text-3)]">Importing</p>
        <h2 className="truncate text-[13px] font-semibold" title={source}>
          {source}
        </h2>
      </div>
      <div
        role="progressbar"
        aria-label="Import progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={
          percent === undefined ? steps[current]?.label : `${percent}%`
        }
        className="relative h-1 overflow-hidden rounded-full bg-[var(--sn-bg-3)]"
      >
        {percent === undefined ? (
          <div className="sn-indeterminate absolute inset-y-0 w-1/3 rounded-full bg-[var(--sn-accent-line)]" />
        ) : (
          <div
            className="h-full rounded-full bg-[var(--sn-accent-line)] transition-[width] duration-150"
            style={{ width: `${percent}%` }}
          />
        )}
      </div>
      <ol className="space-y-1.5" aria-label="Steps">
        {steps.map((step, i) => {
          const done = i < current;
          const active = i === current;
          return (
            <li
              key={step.id}
              aria-current={active ? "step" : undefined}
              className={`flex items-center gap-2 text-[12px] ${done || active ? "text-[var(--sn-text)]" : "text-[var(--sn-text-3)]"}`}
            >
              <span className="grid h-4 w-4 shrink-0 place-items-center">
                {done ? (
                  <Check
                    size={13}
                    className="text-[var(--sn-success)]"
                    aria-hidden="true"
                  />
                ) : active ? (
                  <Loader2
                    size={13}
                    className="sn-spin text-[var(--sn-accent-line)]"
                    aria-hidden="true"
                  />
                ) : (
                  <span className="h-1 w-1 rounded-full bg-current opacity-50" />
                )}
              </span>
              <span>{step.label}</span>
              {active && percent !== undefined && (
                <span className="ml-auto text-[11px] text-[var(--sn-text-3)] tabular-nums">
                  {percent}%
                </span>
              )}
            </li>
          );
        })}
      </ol>
      <div className="sr-only" role="status" aria-live="polite">
        {cancelling ? "Cancelling" : steps[current]?.label}
      </div>
      <div className="mt-auto">
        <Button
          variant="secondary"
          full
          disabled={cancelling}
          onClick={() => controller.cancel()}
        >
          {cancelling ? "Cancelling…" : "Cancel"}
        </Button>
      </div>
    </div>
  );
}
