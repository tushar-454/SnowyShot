import {
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { Logo, MoreIcon } from "./icons";
import { type BarId, type BarTool } from "./tools";
import { useDockPosition } from "./use-position";

type Tip = { text: string; key?: string; left: number };

/** The author's profile; the logo opens it in a new tab. */
const profileUrl = "https://github.com/tushar-454";

type Props = {
  dock: RefObject<HTMLDivElement | null>;
  /** Every tool; hidden ones stay mounted so they can animate in and out. */
  items: (BarTool & { shown: boolean })[];
  active: BarId | null;
  moreOpen: boolean;
  busy: boolean;
  /** Replaces the tool buttons while a mode (capture, responsive...) runs. */
  pill?: ReactNode;
  /** Popovers and toasts that sit above the bar. */
  children?: ReactNode;
  onTool: (id: BarId, event: React.MouseEvent) => void;
  onToolMenu: (id: BarId) => void;
  onMore: () => void;
};

export function Bar({
  dock,
  items,
  active,
  moreOpen,
  busy,
  pill,
  children,
  onTool,
  onToolMenu,
  onMore,
}: Props) {
  const { style, handle } = useDockPosition(dock);
  const [tip, setTip] = useState<Tip>();
  const [rove, setRove] = useState(0);
  const row = useRef<HTMLDivElement>(null);

  const show = (button: HTMLElement, text: string, key?: string) => {
    const frame = dock.current?.getBoundingClientRect();
    const box = button.getBoundingClientRect();
    if (!frame) return;
    setTip({ text, key, left: box.left - frame.left + box.width / 2 });
  };
  const visible = items.filter((item) => item.shown);
  const at = Math.min(rove, visible.length);
  const buttons = () =>
    Array.from(
      row.current?.querySelectorAll<HTMLButtonElement>("button") ?? [],
    ).filter((button) => !button.closest("[inert]"));
  const arrows = (event: KeyboardEvent<HTMLDivElement>) => {
    const list = buttons();
    const index = list.indexOf(event.target as HTMLButtonElement);
    if (index < 0) return;
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (step === undefined && event.key !== "Home" && event.key !== "End")
      return;
    event.preventDefault();
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? list.length - 1
          : (index + (step ?? 0) + list.length) % list.length;
    setRove(next);
    list[next]?.focus();
  };
  const tooltipProps = (text: string, key?: string) => ({
    onPointerEnter: (event: React.PointerEvent<HTMLElement>) =>
      show(event.currentTarget, text, key),
    onPointerLeave: () => setTip(undefined),
    onFocus: (event: React.FocusEvent<HTMLElement>) => {
      if (event.currentTarget.matches(":focus-visible"))
        show(event.currentTarget, text, key);
    },
    onBlur: () => setTip(undefined),
  });

  return (
    <div className="sb-dock" ref={dock} style={style}>
      <div className="sb-glow" aria-hidden="true" />
      <div className="sb-row">
        <a
          className="sb-logo"
          href={profileUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Visit GitHub"
          draggable={false}
          {...handle}
          {...tooltipProps("Visit GitHub")}
        >
          <Logo size={26} />
        </a>
        <div
          className="sb-bar"
          role="toolbar"
          aria-label="SnowyShot tools"
          ref={row}
          onKeyDown={pill ? undefined : arrows}
        >
          {pill ?? (
            <>
              <div className="sb-tools">
                {items.map(({ id, label, name, key, Icon, shown }) => {
                  const index = visible.findIndex((item) => item.id === id);
                  return (
                    <div
                      key={id}
                      className="sb-slot"
                      data-shown={shown}
                      inert={!shown}
                      aria-hidden={!shown}
                    >
                      <button
                        className="sb-tool"
                        data-tool={id}
                        aria-label={name}
                        aria-pressed={active === id}
                        aria-keyshortcuts={key}
                        tabIndex={at === index ? 0 : -1}
                        disabled={busy}
                        onClick={(event) => {
                          setTip(undefined);
                          if (event.nativeEvent.isTrusted) onTool(id, event);
                        }}
                        onContextMenu={(event) => {
                          if (id !== "screenshot") return;
                          event.preventDefault();
                          onToolMenu(id);
                        }}
                        {...tooltipProps(label, key)}
                      >
                        <Icon size={24} />
                      </button>
                    </div>
                  );
                })}
              </div>
              <i className="sb-divider" aria-hidden="true" />
              <button
                className="sb-tool"
                data-tool="more"
                aria-label="More tools"
                aria-haspopup="menu"
                aria-expanded={moreOpen}
                aria-pressed={moreOpen}
                tabIndex={at === visible.length ? 0 : -1}
                onClick={(event) => {
                  setTip(undefined);
                  if (event.nativeEvent.isTrusted) onMore();
                }}
                {...tooltipProps("More tools")}
              >
                <MoreIcon size={24} />
              </button>
            </>
          )}
        </div>
      </div>
      {tip && !pill && (
        <div className="sb-tip" role="tooltip" style={{ left: tip.left }}>
          {tip.text}
          {tip.key && <kbd>{tip.key}</kbd>}
        </div>
      )}
      {children}
    </div>
  );
}
