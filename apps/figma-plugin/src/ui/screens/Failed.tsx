import { CircleAlert } from "lucide-react";
import { useState } from "react";
import { useController } from "../context";
import { CopyDiagnostics } from "../components/CopyDiagnostics";
import { Button, Notice } from "../primitives";
import { stepTitle } from "../progress";
import { useStore } from "../store";

export function Failed() {
  const controller = useController();
  const failure = useStore((s) => s.failure);
  const phase = useStore((s) => s.phase);
  const [details, setDetails] = useState(false);
  if (phase === "cancelled") {
    return (
      <div className="flex h-full flex-col gap-3">
        <div>
          <h2 className="text-[13px] font-semibold">Import cancelled</h2>
          <p className="mt-0.5 text-[11px] text-[var(--sn-text-2)]">
            Nothing was left on your canvas.
          </p>
        </div>
        <div className="mt-auto flex gap-2">
          <Button variant="primary" full onClick={() => controller.reset()}>
            Back
          </Button>
        </div>
      </div>
    );
  }
  if (!failure) return null;
  return (
    <div className="sn-enter flex h-full min-h-0 flex-col gap-3">
      <Notice tone="danger" icon={<CircleAlert size={14} aria-hidden="true" />}>
        <p className="text-[12px] font-medium">{failure.message}</p>
        {failure.hint && <p className="mt-0.5">{failure.hint}</p>}
        {failure.step && (
          <p className="mt-0.5">Stopped during: {stepTitle[failure.step]}.</p>
        )}
        {failure.rolledBack && (
          <p className="mt-0.5">Partial output was removed from your file.</p>
        )}
      </Notice>
      {failure.detail && (
        <div>
          <button
            type="button"
            aria-expanded={details}
            onClick={() => setDetails(!details)}
            className="text-[11px] text-[var(--sn-text-2)] underline-offset-2 hover:underline"
          >
            {details ? "Hide technical details" : "Show technical details"}
          </button>
          {details && (
            <pre className="sn-scroll mt-1.5 max-h-[160px] overflow-auto rounded-md bg-[var(--sn-bg-2)] p-2 font-mono text-[10px] leading-4 break-words whitespace-pre-wrap text-[var(--sn-text-2)]">
              {failure.detail}
            </pre>
          )}
        </div>
      )}
      <CopyDiagnostics className="self-start" />
      <div className="mt-auto flex gap-2">
        <Button variant="secondary" onClick={() => controller.reset()}>
          Back
        </Button>
        <Button
          variant="primary"
          className="flex-1"
          onClick={() => controller.retry()}
        >
          Try again
        </Button>
      </div>
    </div>
  );
}
