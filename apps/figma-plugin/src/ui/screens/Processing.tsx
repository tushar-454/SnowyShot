import { Check, ChevronDown, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useController } from "../context";
import { Button } from "../primitives";
import {
  overallPercent,
  stepDetail,
  stepRank,
  stepTitle,
  type Step,
} from "../progress";
import { useStore } from "../store";

/** Steps shown in the optional technical list, in the order they run. */
const listed: Step[] = [
  "reading",
  "rendering",
  "converting",
  "transferring",
  "fonts",
  "images",
  "layers",
  "styles",
  "finishing",
];

/** The main thread has reported nothing for this long: say so, honestly. */
const quietAfterMs = 10_000;

const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
};

export function Processing() {
  const controller = useController();
  const { phase, step, progress, overall, source, startedAt, lastMainAt } =
    useStore();
  const [now, setNow] = useState(() => performance.now());
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const id = setInterval(() => setNow(performance.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const current: Step = step ?? "reading";
  const cancelling = current === "cancelling";
  const title = stepTitle[current];
  const detail = stepDetail(current, progress);
  const percent =
    overall ?? (progress ? overallPercent(current, progress) : undefined);
  const waiting =
    phase === "inserting" && !cancelling && now - lastMainAt > quietAfterMs;
  const elapsed = startedAt ? clock(now - startedAt) : undefined;
  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div>
        <p className="text-[11px] text-[var(--sn-text-3)]">Importing</p>
        <h2 className="truncate text-[13px] font-semibold" title={source}>
          {source}
        </h2>
      </div>
      <div className="space-y-1.5">
        <div
          role="progressbar"
          aria-label="Import progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          aria-valuetext={
            percent === undefined ? title : `${title}, ${percent}%`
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
        <div className="flex items-baseline gap-2">
          <p className="min-w-0 flex-1 truncate text-[12px] font-medium">
            {title}
          </p>
          {percent !== undefined && (
            <span className="text-[11px] text-[var(--sn-text-3)] tabular-nums">
              {percent}%
            </span>
          )}
        </div>
        <p className="min-h-4 text-[11px] text-[var(--sn-text-2)] tabular-nums">
          {detail}
          {detail && elapsed ? " · " : ""}
          {elapsed}
        </p>
        {waiting && (
          <p role="status" className="text-[11px] text-[var(--sn-text-2)]">
            Figma has not reported progress for {clock(now - lastMainAt)}. Large
            designs can take a while; you can cancel at any time.
          </p>
        )}
      </div>
      <div>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="flex items-center gap-1 text-[11px] text-[var(--sn-text-2)] hover:text-[var(--sn-text)]"
        >
          Technical details
          <ChevronDown
            size={12}
            className={`transition-transform ${open ? "rotate-180" : ""}`}
            aria-hidden="true"
          />
        </button>
        {open && (
          <ol className="mt-1.5 space-y-1" aria-label="Steps">
            {listed.map((id) => {
              const done = stepRank[id] < stepRank[current];
              const active = id === current;
              return (
                <li
                  key={id}
                  aria-current={active ? "step" : undefined}
                  className={`flex items-center gap-2 text-[11px] ${done || active ? "text-[var(--sn-text)]" : "text-[var(--sn-text-3)]"}`}
                >
                  <span className="grid h-4 w-4 shrink-0 place-items-center">
                    {done ? (
                      <Check
                        size={12}
                        className="text-[var(--sn-success)]"
                        aria-hidden="true"
                      />
                    ) : active ? (
                      <Loader2
                        size={12}
                        className="sn-spin text-[var(--sn-accent-line)]"
                        aria-hidden="true"
                      />
                    ) : (
                      <span className="h-1 w-1 rounded-full bg-current opacity-50" />
                    )}
                  </span>
                  {stepTitle[id]}
                </li>
              );
            })}
          </ol>
        )}
      </div>
      <div className="sr-only" role="status" aria-live="polite">
        {title}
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
