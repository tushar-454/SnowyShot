import { useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import { X } from "lucide-react";

type Props = {
  dock: RefObject<HTMLDivElement | null>;
  /** `data-tool` value of the button this popover grows out of. */
  anchor: string;
  width: number;
  label: string;
  className?: string;
  role?: "dialog" | "menu" | "region";
  title?: string;
  subtitle?: string;
  actions?: ReactNode;
  onClose?: () => void;
  children: ReactNode;
};

/** A card above the dock, centred on its trigger and kept inside the viewport. */
export function Popover({
  dock,
  anchor,
  width,
  label,
  className = "",
  role = "region",
  title,
  subtitle,
  actions,
  onClose,
  children,
}: Props) {
  const card = useRef<HTMLElement>(null);
  const fit = Math.min(width, innerWidth - 16);
  useLayoutEffect(() => {
    const element = dock.current;
    if (!element) return;
    const place = () => {
      const frame = element.getBoundingClientRect();
      const target =
        element.querySelector(`[data-tool="${anchor}"]`) ?? element;
      const box = target.getBoundingClientRect();
      const wide = Math.min(width, innerWidth - 16);
      const wanted = box.left - frame.left + box.width / 2 - wide / 2;
      const low = 8 - frame.left;
      const high = innerWidth - 8 - frame.left - wide;
      // Written straight to the element: the dock can change width on every
      // frame of an animation, and the card must follow it without lagging.
      if (card.current)
        card.current.style.left = `${Math.min(Math.max(wanted, low), Math.max(low, high))}px`;
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(element);
    window.addEventListener("resize", place);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [anchor, dock, width]);
  return (
    <section
      ref={card}
      className={`sb-pop ${className}`}
      role={role}
      aria-label={label}
      style={{ width: fit }}
    >
      {(title || onClose) && (
        <header className="sb-pop-head">
          <div>
            {title && <strong>{title}</strong>}
            {subtitle && <small>{subtitle}</small>}
          </div>
          {actions}
          {onClose && (
            <button
              className="sb-icon"
              aria-label={`Close ${label}`}
              title="Close"
              onClick={onClose}
            >
              <X size={14} />
            </button>
          )}
        </header>
      )}
      {children}
    </section>
  );
}
