import { useEffect, useState, type RefObject } from "react";
import { Camera, Clipboard, Crop, Download, MousePointer2 } from "lucide-react";
import type { Settings } from "../../lib/settings";
import { FullPageIcon } from "./icons";
import { Popover } from "./Popover";

export type ShotChoice = "viewport" | "full" | "area" | "element";

export function ScreenshotMenu({
  dock,
  output,
  disabled,
  onChoose,
  onOutput,
}: {
  dock: RefObject<HTMLDivElement | null>;
  output: Settings["screenshotOutput"];
  disabled: boolean;
  onChoose: (choice: ShotChoice) => void;
  onOutput: (output: Settings["screenshotOutput"]) => void;
}) {
  const items = [
    { id: "viewport", label: "Viewport", Icon: Camera },
    { id: "full", label: "Full page", Icon: FullPageIcon },
    { id: "area", label: "Select area", Icon: Crop },
    { id: "element", label: "Select element", Icon: MousePointer2 },
  ] as const;
  return (
    <Popover
      dock={dock}
      anchor="screenshot"
      width={200}
      role="menu"
      label="Screenshot options"
      className="sb-menu"
    >
      {items.map(({ id, label, Icon }) => (
        <button
          key={id}
          className="sb-item"
          role="menuitem"
          disabled={disabled}
          onClick={(event) => {
            if (event.nativeEvent.isTrusted) onChoose(id);
          }}
        >
          <Icon size={16} />
          <span>{label}</span>
        </button>
      ))}
      <hr />
      <label className="sb-item sb-field">
        <span>After capture</span>
        <select
          aria-label="After capture"
          value={output}
          onChange={(event) => {
            if (event.nativeEvent.isTrusted)
              onOutput(event.target.value as Settings["screenshotOutput"]);
          }}
        >
          <option value="preview">Preview tab</option>
          <option value="download">Download</option>
          <option value="copy">Copy image</option>
        </select>
      </label>
    </Popover>
  );
}

type Shot = { blob: Blob; width: number; height: number };

/** Fallback when a preview tab cannot be opened: preview, save and copy here. */
export function ShotPreview({
  dock,
  shot,
  onSave,
  onCopy,
  onClose,
}: {
  dock: RefObject<HTMLDivElement | null>;
  shot: Shot;
  onSave: () => void;
  onCopy: () => void;
  onClose: () => void;
}) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const objectUrl = URL.createObjectURL(shot.blob);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [shot]);
  return (
    <Popover
      dock={dock}
      anchor="screenshot"
      width={340}
      label="Screenshot preview"
      title="Screenshot"
      subtitle={`${shot.width} × ${shot.height} px`}
      onClose={onClose}
      className="sb-extra"
    >
      <div className="ss-content">
        <div className="ss-preview">
          {url && (
            <img
              src={url}
              alt={`Screenshot preview, ${shot.width} by ${shot.height} pixels`}
            />
          )}
          <div className="ss-row">
            <button
              onClick={(event) => {
                if (event.nativeEvent.isTrusted) onSave();
              }}
            >
              <Download size={15} /> Save image
            </button>
            <button
              onClick={(event) => {
                if (event.nativeEvent.isTrusted) onCopy();
              }}
            >
              <Clipboard size={15} /> Copy image
            </button>
          </div>
        </div>
      </div>
    </Popover>
  );
}
