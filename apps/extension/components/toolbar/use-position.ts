import { extensionApi } from "../../lib/extension-api";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type RefObject,
} from "react";

type Offset = { dx: number; dy: number };
const key = "toolbarOffset";
const margin = 4;
const rest = 16;

const valid = (value: unknown): value is Offset =>
  !!value &&
  typeof value === "object" &&
  "dx" in value &&
  "dy" in value &&
  typeof value.dx === "number" &&
  typeof value.dy === "number" &&
  Number.isFinite(value.dx) &&
  Number.isFinite(value.dy);

/**
 * Keeps the dock at the bottom centre and lets the logo tile move it. The
 * offset from the default spot is saved, so it survives resizing and reloads.
 */
export function useDockPosition(dock: RefObject<HTMLElement | null>) {
  const [offset, setOffset] = useState<Offset>({ dx: 0, dy: 0 });
  const current = useRef(offset);
  const drag = useRef<{ x: number; y: number; start: Offset } | null>(null);
  // True once the pointer travelled far enough to count as a drag, so the
  // click that follows a drag does not also follow the logo's link.
  const dragged = useRef(false);

  const clamp = useCallback(
    (next: Offset): Offset => {
      const box = dock.current?.getBoundingClientRect();
      if (!box) return next;
      const room = Math.max(0, (innerWidth - box.width) / 2 - margin);
      return {
        dx: Math.min(Math.max(next.dx, -room), room),
        dy: Math.min(
          Math.max(next.dy, rest + margin + box.height - innerHeight),
          rest - margin,
        ),
      };
    },
    [dock],
  );
  const apply = useCallback(
    (next: Offset, save: boolean) => {
      const clamped = clamp(next);
      const same =
        clamped.dx === current.current.dx && clamped.dy === current.current.dy;
      current.current = clamped;
      if (!same) setOffset(clamped);
      if (save) void extensionApi.storage.local.set({ [key]: clamped });
    },
    [clamp],
  );

  useEffect(() => {
    let live = true;
    void extensionApi.storage.local.get(key).then(
      ({ [key]: saved }) => {
        if (live && valid(saved)) apply(saved, false);
      },
      () => {},
    );
    const resize = () => apply(current.current, false);
    window.addEventListener("resize", resize);
    return () => {
      live = false;
      window.removeEventListener("resize", resize);
    };
  }, [apply]);

  // The dock changes width between idle and mode states; keep it on screen.
  useLayoutEffect(() => {
    const element = dock.current;
    if (!element) return;
    const observer = new ResizeObserver(() => apply(current.current, false));
    observer.observe(element);
    return () => observer.disconnect();
  }, [apply, dock]);

  const style: CSSProperties = {
    left: `calc(50% + ${offset.dx}px)`,
    bottom: rest - offset.dy,
  };
  const handle = {
    onPointerDown(event: PointerEvent<HTMLElement>) {
      if (!event.isTrusted || event.button !== 0) return;
      dragged.current = false;
      drag.current = {
        x: event.clientX,
        y: event.clientY,
        start: current.current,
      };
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerMove(event: PointerEvent<HTMLElement>) {
      const origin = drag.current;
      if (!origin) return;
      if (
        !dragged.current &&
        Math.hypot(event.clientX - origin.x, event.clientY - origin.y) < 5
      )
        return;
      dragged.current = true;
      apply(
        {
          dx: origin.start.dx + event.clientX - origin.x,
          dy: origin.start.dy + event.clientY - origin.y,
        },
        false,
      );
    },
    onLostPointerCapture() {
      if (!drag.current) return;
      drag.current = null;
      if (dragged.current) apply(current.current, true);
    },
    onClick(event: MouseEvent<HTMLElement>) {
      if (!dragged.current) return;
      dragged.current = false;
      event.preventDefault();
    },
    onKeyDown(event: KeyboardEvent<HTMLElement>) {
      const keys: Record<string, [number, number]> = {
        ArrowLeft: [-12, 0],
        ArrowRight: [12, 0],
        ArrowUp: [0, -12],
        ArrowDown: [0, 12],
      };
      const delta = keys[event.key];
      if (!delta) return;
      event.preventDefault();
      apply(
        {
          dx: current.current.dx + delta[0],
          dy: current.current.dy + delta[1],
        },
        true,
      );
    },
  };
  return { style, handle };
}
