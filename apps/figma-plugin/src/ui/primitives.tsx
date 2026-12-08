import {
  forwardRef,
  type ButtonHTMLAttributes,
  type ReactNode,
  useId,
} from "react";

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost";
  full?: boolean;
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  function Button(
    { variant = "secondary", full, className = "", ...props },
    ref,
  ) {
    const styles = {
      primary:
        "bg-[var(--sn-accent)] text-[var(--sn-accent-text)] border-transparent hover:brightness-110 active:brightness-95",
      secondary:
        "bg-transparent text-[var(--sn-text)] border-[var(--sn-border-strong)] hover:bg-[var(--sn-hover)]",
      ghost:
        "bg-transparent text-[var(--sn-text-2)] border-transparent hover:bg-[var(--sn-hover)] hover:text-[var(--sn-text)]",
    }[variant];
    return (
      <button
        ref={ref}
        type="button"
        className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-md border px-3 text-[12px] font-medium whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${full ? "w-full" : ""} ${styles} ${className}`}
        {...props}
      />
    );
  },
);

export function Switch({
  checked,
  onChange,
  label,
  hint,
  disabled,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
  hint?: string;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex min-h-8 items-center justify-between gap-3 py-1">
      <div className="min-w-0">
        <label
          htmlFor={id}
          className="block cursor-pointer text-[12px] leading-4 text-[var(--sn-text)]"
        >
          {label}
        </label>
        {hint && (
          <p className="text-[11px] leading-4 text-[var(--sn-text-3)]">
            {hint}
          </p>
        )}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative h-4 w-7 shrink-0 rounded-full border transition-colors disabled:opacity-50 ${
          checked
            ? "border-transparent bg-[var(--sn-accent)]"
            : "border-[var(--sn-border-strong)] bg-[var(--sn-bg-3)]"
        }`}
      >
        <span
          className={`absolute top-1/2 left-0.5 h-3 w-3 -translate-y-1/2 rounded-full transition-transform ${
            checked
              ? "translate-x-3 bg-[var(--sn-accent-text)]"
              : "bg-[var(--sn-text-3)]"
          }`}
        />
      </button>
    </div>
  );
}

export function Notice({
  tone,
  children,
  icon,
}: {
  tone: "danger" | "warning" | "info";
  children: ReactNode;
  icon?: ReactNode;
}) {
  const palette = {
    danger: "bg-[var(--sn-danger-bg)] text-[var(--sn-danger)]",
    warning: "bg-[var(--sn-warning-bg)] text-[var(--sn-warning)]",
    info: "bg-[var(--sn-accent-soft)] text-[var(--sn-text-2)]",
  }[tone];
  return (
    <div
      role={tone === "danger" ? "alert" : "status"}
      className={`flex items-start gap-2 rounded-md px-2.5 py-2 text-[11px] leading-4 ${palette}`}
    >
      {icon && <span className="mt-px shrink-0">{icon}</span>}
      <div className="min-w-0 break-words">{children}</div>
    </div>
  );
}

export function SectionLabel({
  children,
  htmlFor,
}: {
  children: ReactNode;
  htmlFor?: string;
}) {
  return (
    <label
      htmlFor={htmlFor}
      className="mb-1.5 block text-[11px] font-medium text-[var(--sn-text-2)]"
    >
      {children}
    </label>
  );
}

export function Logo({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 128 128" aria-hidden="true">
      <rect x="4" y="4" width="120" height="120" rx="29" fill="#10273b" />
      <g
        stroke="#a7e4fc"
        strokeWidth="6.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      >
        <path d="M64 23v82M28.5 43.5l71 41M28.5 84.5l71-41" />
        <path d="m51 29 13 13 13-13m-26 70 13-13 13 13M29 57l17-4-4-17m44 56-4-17 17-4m-70 0 17 4-4 17m44-56-4 17 17 4" />
      </g>
    </svg>
  );
}
