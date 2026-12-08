import { useState } from "react";
import { Monitor, RotateCw } from "lucide-react";
import { send } from "../lib/messages";
import { describe } from "../lib/actions";

const presets = {
  Phone: { width: 390, height: 844, deviceScaleFactor: 3, mobile: true },
  Tablet: { width: 768, height: 1024, deviceScaleFactor: 2, mobile: true },
  Desktop: { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false },
};

export function Responsive({
  report,
  screenshot,
}: {
  report: (message: string) => void;
  screenshot: () => void;
}) {
  const [device, setDevice] = useState(presets.Phone);
  const [busy, setBusy] = useState(false);
  const apply = async (restore: boolean) => {
    setBusy(true);
    try {
      await send({ kind: "emulate", device: restore ? null : device });
      report(
        restore
          ? "Original viewport restored."
          : `Viewport set to ${device.width} × ${device.height}.`,
      );
    } catch (error) {
      report(describe(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div className="ss-row">
        {Object.entries(presets).map(([name, preset]) => (
          <button key={name} onClick={() => setDevice(preset)}>
            {name}
          </button>
        ))}
      </div>
      <div className="ss-row">
        <label className="ss-field">
          Width
          <input
            type="number"
            min="240"
            max="3840"
            value={device.width}
            onChange={(event) =>
              setDevice({ ...device, width: Number(event.target.value) })
            }
          />
        </label>
        <label className="ss-field">
          Height
          <input
            type="number"
            min="240"
            max="4000"
            value={device.height}
            onChange={(event) =>
              setDevice({ ...device, height: Number(event.target.value) })
            }
          />
        </label>
        <label className="ss-field">
          DPR
          <input
            type="number"
            min="1"
            max="4"
            step="0.25"
            value={device.deviceScaleFactor}
            onChange={(event) =>
              setDevice({
                ...device,
                deviceScaleFactor: Number(event.target.value),
              })
            }
          />
        </label>
        <button
          title="Rotate viewport"
          aria-label="Rotate viewport"
          onClick={() =>
            setDevice({ ...device, width: device.height, height: device.width })
          }
        >
          <RotateCw size={15} />
        </button>
      </div>
      <label className="ss-check">
        <input
          type="checkbox"
          checked={device.mobile}
          onChange={(event) =>
            setDevice({ ...device, mobile: event.target.checked })
          }
        />{" "}
        Mobile emulation
      </label>
      <div className="ss-row">
        <button
          className="ss-primary"
          disabled={busy}
          onClick={(event) => {
            if (event.nativeEvent.isTrusted) void apply(false);
          }}
        >
          <Monitor size={15} /> Apply viewport
        </button>
        <button
          disabled={busy}
          onClick={(event) => {
            if (event.nativeEvent.isTrusted) void apply(true);
          }}
        >
          Restore
        </button>
      </div>
      <button
        disabled={busy}
        onClick={(event) => {
          if (event.nativeEvent.isTrusted) screenshot();
        }}
      >
        Capture viewport
      </button>
    </>
  );
}
