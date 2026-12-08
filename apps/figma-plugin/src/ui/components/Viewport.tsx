import {
  Laptop,
  Monitor,
  Smartphone,
  Tablet,
  SlidersHorizontal,
} from "lucide-react";
import { useId } from "react";
import { viewportPresets, type ViewportId } from "../../shared/preferences";
import { useStore } from "../store";
import { useController } from "../context";
import { SectionLabel } from "../primitives";

const icons = {
  desktop: Monitor,
  laptop: Laptop,
  tablet: Tablet,
  mobile: Smartphone,
  custom: SlidersHorizontal,
} as const;

const order: ViewportId[] = ["desktop", "laptop", "tablet", "mobile", "custom"];

export function ViewportPicker({ disabled }: { disabled?: boolean }) {
  const prefs = useStore((s) => s.prefs);
  const patch = useStore((s) => s.patchPrefs);
  const controller = useController();
  const id = useId();
  const current =
    prefs.viewport === "custom"
      ? { width: prefs.customWidth, height: prefs.customHeight }
      : viewportPresets[prefs.viewport];

  const choose = (viewport: ViewportId) => {
    patch({ viewport });
    controller.savePrefs();
  };
  const numeric =
    (key: "customWidth" | "customHeight", min: number) => (value: string) => {
      const n = Math.round(Number(value));
      if (Number.isFinite(n))
        patch({ [key]: Math.min(4096, Math.max(min, n)) });
    };

  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between">
        <SectionLabel htmlFor={`${id}-group`}>Viewport</SectionLabel>
        <span
          className="mb-1.5 text-[11px] text-[var(--sn-text-3)] tabular-nums"
          aria-live="polite"
        >
          {current.width} × {current.height}px
        </span>
      </div>
      <div
        id={`${id}-group`}
        role="radiogroup"
        aria-label="Viewport"
        className="grid grid-cols-5 gap-1 rounded-lg bg-[var(--sn-bg-2)] p-0.5"
      >
        {order.map((key) => {
          const Icon = icons[key];
          const active = prefs.viewport === key;
          const label =
            key === "custom" ? "Custom" : viewportPresets[key].label;
          return (
            <button
              key={key}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={disabled}
              onClick={() => choose(key)}
              title={
                key === "custom"
                  ? "Custom size"
                  : `${label} ${viewportPresets[key].width}px`
              }
              className={`flex h-12 flex-col items-center justify-center gap-0.5 rounded-md text-[10px] leading-3 transition-colors disabled:opacity-50 ${
                active
                  ? "bg-[var(--sn-bg)] text-[var(--sn-text)] shadow-[0_0_0_1px_var(--sn-border)]"
                  : "text-[var(--sn-text-2)] hover:text-[var(--sn-text)]"
              }`}
            >
              <Icon size={14} strokeWidth={1.75} aria-hidden="true" />
              <span>{label}</span>
            </button>
          );
        })}
      </div>
      {prefs.viewport === "custom" && (
        <div className="mt-2 flex items-center gap-2">
          {(["customWidth", "customHeight"] as const).map((key, i) => (
            <label
              key={key}
              className="flex flex-1 items-center gap-1.5 text-[11px] text-[var(--sn-text-2)]"
            >
              <span className="w-8">{i === 0 ? "Width" : "Height"}</span>
              <input
                type="number"
                inputMode="numeric"
                min={240}
                max={4096}
                value={prefs[key]}
                disabled={disabled}
                onChange={(e) => numeric(key, 240)(e.target.value)}
                onBlur={() => controller.savePrefs()}
                className="h-7 w-full min-w-0 rounded-md border border-[var(--sn-border-strong)] bg-[var(--sn-bg)] px-2 text-[12px] tabular-nums"
              />
            </label>
          ))}
        </div>
      )}
    </div>
  );
}
