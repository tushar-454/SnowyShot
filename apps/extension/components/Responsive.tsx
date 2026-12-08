import { useEffect, useState } from "react";
import { Monitor, RotateCw } from "lucide-react";
import { emulation, send, type Device } from "../lib/messages";
import { describe } from "../lib/actions";

const presets = {
  Mobile: { width: 390, height: 844, deviceScaleFactor: 3, mobile: true },
  Tablet: { width: 768, height: 1024, deviceScaleFactor: 2, mobile: true },
  Laptop: { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false },
  Desktop: { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false },
};

export function Responsive({
  report,
  screenshot,
}: {
  report: (message: string) => void;
  screenshot: () => void;
}) {
  const [device, setDevice] = useState<Device>(presets.Mobile);
  const [busy, setBusy] = useState(false);
  const [preset, setPreset] = useState("");
  const [size, setSize] = useState(() => [innerWidth, innerHeight]);
  const [lifetime] = useState(() => new AbortController());
  useEffect(() => () => lifetime.abort(), [lifetime]);
  useEffect(() => {
    let live = true;
    void chrome.storage.local.get("customViewport").then(
      ({ customViewport }) => {
        const parsed = emulation.safeParse(customViewport);
        if (live && parsed.success) setDevice(parsed.data);
      },
      (error) => {
        if (live) report(describe(error));
      },
    );
    const resize = () => setSize([innerWidth, innerHeight]);
    window.addEventListener("resize", resize);
    return () => {
      live = false;
      window.removeEventListener("resize", resize);
    };
  }, [report]);
  const apply = async (next: Device | null, name = "") => {
    setBusy(true);
    try {
      const validated = next ? emulation.safeParse(next) : undefined;
      if (validated && !validated.success)
        throw new Error(
          "Enter a width of 240–3840, height of 240–4000 and DPR of 1–4.",
        );
      await send({ kind: "emulate", device: next });
      if (lifetime.signal.aborted) return;
      setPreset(name);
      setSize([innerWidth, innerHeight]);
      report(
        next
          ? `Viewport set to ${next.width} × ${next.height}.`
          : "Original viewport restored.",
      );
      if (next && !name)
        await chrome.storage.local.set({ customViewport: next });
    } catch (error) {
      if (!lifetime.signal.aborted) report(describe(error));
    } finally {
      if (!lifetime.signal.aborted) setBusy(false);
    }
  };
  return (
    <>
      <p>
        Current viewport {size[0]} × {size[1]} CSS px
      </p>
      <div className="ss-row">
        {Object.entries(presets).map(([name, next]) => (
          <button
            key={name}
            disabled={busy}
            aria-pressed={preset === name}
            onClick={(event) => {
              if (event.nativeEvent.isTrusted) void apply(next, name);
            }}
          >
            {name}
          </button>
        ))}
      </div>
      <details>
        <summary>Custom viewport</summary>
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
              setDevice({
                ...device,
                width: device.height,
                height: device.width,
              })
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
              if (event.nativeEvent.isTrusted) void apply(device);
            }}
          >
            <Monitor size={15} /> Apply viewport
          </button>
        </div>
      </details>
      <div className="ss-row">
        <button
          disabled={busy}
          onClick={(event) => {
            if (event.nativeEvent.isTrusted) void apply(null);
          }}
        >
          Restore
        </button>
        <button
          disabled={busy}
          onClick={(event) => {
            if (event.nativeEvent.isTrusted) screenshot();
          }}
        >
          Capture viewport
        </button>
      </div>
    </>
  );
}
