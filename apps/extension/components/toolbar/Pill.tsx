import { useState, type RefObject } from "react";
import {
  Check,
  ChevronDown,
  Columns3,
  Info,
  LoaderCircle,
  Maximize,
  Monitor,
  RefreshCw,
  Smartphone,
  Tablet,
  TriangleAlert,
} from "lucide-react";
import { FullPageIcon, SparkCursor } from "./icons";
import { Popover } from "./Popover";

export type PillState =
  | { kind: "pick"; count: number }
  | { kind: "hint"; text: string }
  | { kind: "work"; stage: string; percent?: number }
  | { kind: "done"; text: string; spoken?: string; details: boolean }
  | { kind: "retry"; text: string }
  | { kind: "error"; text: string };

type Handlers = {
  onCapture: () => void;
  onCancel: () => void;
  onRetry: () => void;
  onDetails: () => void;
};

/** Bar content while a mode runs: a status chip next to Cancel. */
export function Pill({ state, ...on }: { state: PillState } & Handlers) {
  return (
    <div className="sb-pill">
      {state.kind === "pick" &&
        (state.count > 0 ? (
          <button
            className="sb-chip blue"
            onClick={(event) => {
              if (event.nativeEvent.isTrusted) on.onCapture();
            }}
          >
            <SparkCursor /> Capture ({state.count})
          </button>
        ) : (
          <span className="sb-chip blue" role="status">
            <SparkCursor /> Click to Capture
          </span>
        ))}
      {state.kind === "hint" && (
        <span className="sb-chip blue" role="status">
          <SparkCursor /> {state.text}
        </span>
      )}
      {state.kind === "work" && (
        <span className="sb-chip blue" role="status">
          <LoaderCircle className="sb-spin" size={14} aria-hidden="true" />
          {state.stage}
          {state.percent !== undefined ? ` ${Math.round(state.percent)}%` : ""}
        </span>
      )}
      {state.kind === "done" && (
        <>
          <span className="sb-chip green" role="status">
            <Check size={14} aria-hidden="true" /> {state.text}
            {state.spoken && <span className="sb-sr">{state.spoken}</span>}
          </span>
          {state.details && (
            <button
              className="sb-icon"
              aria-label="Capture details"
              title="Capture details"
              onClick={(event) => {
                if (event.nativeEvent.isTrusted) on.onDetails();
              }}
            >
              <Info size={15} />
            </button>
          )}
        </>
      )}
      {state.kind === "retry" && (
        <>
          <span className="sb-chip amber" role="status">
            <TriangleAlert size={14} aria-hidden="true" /> {state.text}
          </span>
          <button
            className="sb-btn solid"
            aria-label="Copy to Figma"
            onClick={(event) => {
              if (event.nativeEvent.isTrusted) on.onRetry();
            }}
          >
            Retry
          </button>
          <button
            className="sb-icon"
            aria-label="Capture details"
            title="Capture details"
            onClick={(event) => {
              if (event.nativeEvent.isTrusted) on.onDetails();
            }}
          >
            <Info size={15} />
          </button>
        </>
      )}
      {state.kind === "error" && (
        <span className="sb-chip red" role="alert">
          <TriangleAlert size={14} aria-hidden="true" /> {state.text}
        </span>
      )}
      <button
        className="sb-btn"
        aria-label={state.kind === "work" ? "Cancel capture" : "Cancel"}
        onClick={on.onCancel}
      >
        {state.kind === "error" ? "Dismiss" : "Cancel"}
      </button>
    </div>
  );
}

export type DeviceKind = "split" | "mobile" | "tablet" | "desktop" | "custom";
export type Device = { kind: DeviceKind; width: number; height: number };
export const presets: Record<
  Exclude<DeviceKind, "split" | "custom">,
  { label: string; width: number; height: number }
> = {
  mobile: { label: "Mobile", width: 375, height: 812 },
  tablet: { label: "Tablet", width: 768, height: 1024 },
  desktop: { label: "Desktop", width: 1440, height: 900 },
};
const deviceIcons = {
  split: Columns3,
  mobile: Smartphone,
  tablet: Tablet,
  desktop: Monitor,
  custom: Maximize,
};
export const deviceLabel = (kind: DeviceKind) =>
  kind === "split"
    ? "Split"
    : kind === "custom"
      ? "Custom"
      : presets[kind].label;

type ResponsiveProps = {
  dock: RefObject<HTMLDivElement | null>;
  device: Device;
  menu: boolean;
  busy: boolean;
  note?: string;
  onMenu: (open: boolean) => void;
  onDevice: (device: Device) => void;
  onRotate: () => void;
  onPick: () => void;
  onFrame: () => void;
  onCancel: () => void;
};

/** Bar content in the responsive device frame. */
export function ResponsivePill({
  dock,
  device,
  menu,
  busy,
  note,
  onMenu,
  onDevice,
  onRotate,
  onPick,
  onFrame,
  onCancel,
}: ResponsiveProps) {
  const [size, setSize] = useState({
    width: String(device.width),
    height: String(device.height),
  });
  const [custom, setCustom] = useState(false);
  const Icon = deviceIcons[device.kind];
  const kinds: DeviceKind[] = [
    "split",
    "mobile",
    "tablet",
    "desktop",
    "custom",
  ];
  const width = Number(size.width);
  const height = Number(size.height);
  const validSize =
    Number.isInteger(width) &&
    Number.isInteger(height) &&
    width >= 240 &&
    width <= 3840 &&
    height >= 240 &&
    height <= 4000;
  return (
    <div className="sb-pill sb-responsive">
      <button
        className="sb-select"
        data-tool="device"
        aria-haspopup="menu"
        aria-expanded={menu}
        aria-label={`Device: ${deviceLabel(device.kind)}`}
        onClick={() => {
          setCustom(false);
          onMenu(!menu);
        }}
      >
        <Icon size={15} aria-hidden="true" />
        <span>{deviceLabel(device.kind)}</span>
        {device.kind !== "split" && (
          <small>
            {device.width}×{device.height}
          </small>
        )}
        <ChevronDown size={13} aria-hidden="true" />
      </button>
      <i className="sb-divider" aria-hidden="true" />
      <button
        className="sb-btn"
        aria-label="Rotate"
        disabled={device.kind === "split" || busy}
        onClick={onRotate}
      >
        <RefreshCw size={14} aria-hidden="true" />
        <span className="sb-label">Rotate</span>
      </button>
      <i className="sb-divider" aria-hidden="true" />
      <button
        className="sb-icon"
        aria-label="Capture element in frame"
        title="Pick an element in the frame"
        disabled={busy}
        onClick={(event) => {
          if (event.nativeEvent.isTrusted) onPick();
        }}
      >
        <SparkCursor size={17} />
      </button>
      <button
        className="sb-icon"
        aria-label="Capture whole frame"
        title="Capture the whole frame"
        disabled={busy}
        onClick={(event) => {
          if (event.nativeEvent.isTrusted) onFrame();
        }}
      >
        <FullPageIcon size={17} />
      </button>
      <i className="sb-divider" aria-hidden="true" />
      <button className="sb-btn" aria-label="Cancel" onClick={onCancel}>
        Cancel
      </button>
      {note && <span className="sb-sr">{note}</span>}
      {menu && (
        <Popover
          dock={dock}
          anchor="device"
          width={custom ? 230 : 190}
          role="menu"
          label="Device list"
          className="sb-menu"
        >
          {kinds.map((kind) => {
            const Item = deviceIcons[kind];
            return (
              <button
                key={kind}
                className="sb-item"
                role="menuitem"
                aria-current={device.kind === kind}
                onClick={() => {
                  if (kind === "custom") {
                    setSize({
                      width: String(device.width),
                      height: String(device.height),
                    });
                    setCustom(true);
                    return;
                  }
                  onMenu(false);
                  onDevice(
                    kind === "split"
                      ? { kind, width: 375, height: 812 }
                      : { kind, ...presets[kind] },
                  );
                }}
              >
                <Item size={15} />
                <span>{deviceLabel(kind)}</span>
                {kind !== "split" && kind !== "custom" && (
                  <small>
                    ({presets[kind].width}×{presets[kind].height})
                  </small>
                )}
              </button>
            );
          })}
          {custom && (
            <form
              className="sb-custom"
              onSubmit={(event) => {
                event.preventDefault();
                if (!validSize) return;
                onMenu(false);
                onDevice({ kind: "custom", width, height });
              }}
            >
              <input
                aria-label="Frame width"
                inputMode="numeric"
                value={size.width}
                onChange={(event) =>
                  setSize({ ...size, width: event.target.value })
                }
              />
              <span>×</span>
              <input
                aria-label="Frame height"
                inputMode="numeric"
                value={size.height}
                onChange={(event) =>
                  setSize({ ...size, height: event.target.value })
                }
              />
              <button className="sb-btn solid" disabled={!validSize}>
                Apply
              </button>
            </form>
          )}
        </Popover>
      )}
    </div>
  );
}
