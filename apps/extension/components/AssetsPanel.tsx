import { useEffect, useState } from "react";
import JSZip from "jszip";
import { Download, Search, Package, Clipboard, Eye } from "lucide-react";
import {
  assetBlob,
  assetFileName,
  discoverAssets,
  type Asset,
} from "../lib/assets";
import { copyText, describe, saveBlob } from "../lib/actions";
import { send } from "../lib/messages";

type Props = { media: boolean; report: (message: string) => void };
type Preview = { url: string; name: string; size: number; type: string };
export function AssetsPanel({ media, report }: Props) {
  const [assets, setAssets] = useState<Asset[] | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("All");
  const [selected, setSelected] = useState<string[]>([]);
  const [preview, setPreview] = useState<Preview>();
  const [job, setJob] = useState<number>();
  const [progress, setProgress] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void discoverAssets(controller.signal, media).then(setAssets, (error) => {
      if (!controller.signal.aborted) report(describe(error));
    });
    return () => controller.abort();
  }, [media, report]);
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview.url);
    },
    [preview],
  );
  useEffect(() => {
    if (job === undefined) return;
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const poll = async () => {
      try {
        const status = await send({ kind: "media.status", id: job });
        if (stopped) return;
        setProgress(
          status.state === "complete"
            ? "Download complete"
            : status.state === "interrupted"
              ? `Download interrupted${status.error ? ` · ${status.error}` : ""}`
              : `${Math.round(status.bytes / 1024)} KB${status.total > 0 ? ` of ${Math.round(status.total / 1024)} KB` : ""}`,
        );
        if (status.state === "in_progress")
          timer = setTimeout(() => {
            void poll();
          }, 600);
        else setJob(undefined);
      } catch (error) {
        if (!stopped) {
          report(describe(error));
          setJob(undefined);
        }
      }
    };
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [job, report]);

  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    try {
      await task();
    } catch (error) {
      report(describe(error));
    } finally {
      setBusy(false);
    }
  };
  const getBlob = (asset: Asset) =>
    assetBlob(asset, AbortSignal.timeout(10_000));
  const download = (asset: Asset, index: number) =>
    run(async () => {
      if (media) {
        if (
          /^https?:|^file:/i.test(asset.source) &&
          !/\.(m3u8|mpd)(?:[?#]|$)/i.test(asset.source) &&
          !(
            asset.element instanceof HTMLMediaElement && asset.element.mediaKeys
          )
        ) {
          setProgress("Starting download…");
          setJob(
            await send({ kind: "media.download", url: asset.source }, 120_000),
          );
          return;
        }
        if (
          !/^(data:|blob:)/.test(asset.source) ||
          (asset.element instanceof HTMLMediaElement && asset.element.mediaKeys)
        )
          throw new Error(
            "This source has no supported direct file. Protected media and segmented streams are excluded.",
          );
      }
      const blob = await getBlob(asset);
      saveBlob(blob, assetFileName(asset, blob, index));
    });
  const pack = () =>
    run(async () => {
      const zip = new JSZip();
      const names = new Set<string>();
      let bytes = 0;
      let failed = 0;
      for (const [i, item] of (assets ?? [])
        .filter((asset) => selected.includes(asset.id))
        .entries()) {
        try {
          const blob = await getBlob(item);
          if (bytes + blob.size > 50 * 1024 * 1024)
            throw new Error("ZIP budget exceeded.");
          bytes += blob.size;
          const name = assetFileName(item, blob, i);
          const unique = names.has(name) ? `${i + 1}-${name}` : name;
          names.add(unique);
          zip.file(unique, await blob.arrayBuffer());
        } catch {
          failed++;
        }
      }
      if (!names.size)
        throw new Error("The selected assets were unavailable offline.");
      saveBlob(
        await zip.generateAsync({ type: "blob" }),
        "snowyshot-assets.zip",
      );
      if (failed) report(`${failed} selected asset(s) could not be exported.`);
    });
  const visible = assets?.filter(
    (asset) =>
      (filter === "All" || asset.kind === filter) &&
      `${asset.kind} ${asset.source}`
        .toLowerCase()
        .includes(query.toLowerCase()),
  );

  return (
    <>
      <div className="ss-row">
        <label className="ss-search">
          <Search size={15} />
          <input
            aria-label="Search assets"
            placeholder="Search sources"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <select
          aria-label="Asset type"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
        >
          {[
            "All",
            ...(media ? ["Video", "Audio"] : ["Image", "SVG", "Font"]),
          ].map((value) => (
            <option key={value}>{value}</option>
          ))}
        </select>
      </div>
      {preview && (
        <div className="ss-preview">
          {preview.type.startsWith("image/") && (
            <img src={preview.url} alt={preview.name} />
          )}
          <div>
            {preview.name} · {(preview.size / 1024).toFixed(1)} KB
          </div>
          <button onClick={() => setPreview(undefined)}>Close preview</button>
        </div>
      )}
      {!assets && <p role="status">Scanning the displayed page…</p>}
      {visible?.length === 0 && (
        <p>{query ? "No matching sources." : "No supported sources found."}</p>
      )}
      <ul className="ss-list">
        {visible?.slice(0, 150).map((asset, i) => (
          <li key={asset.id}>
            <div className="ss-row ss-asset">
              {!media && (
                <input
                  type="checkbox"
                  aria-label={`Select ${asset.source.slice(0, 100)}`}
                  checked={selected.includes(asset.id)}
                  onChange={(event) =>
                    setSelected(
                      event.target.checked
                        ? [...selected, asset.id]
                        : selected.filter((id) => id !== asset.id),
                    )
                  }
                />
              )}
              <div className="ss-asset-text">
                <strong>
                  {asset.kind}
                  {asset.width ? ` · ${asset.width} × ${asset.height}` : ""}
                </strong>
                <span title={asset.source}>
                  {asset.source.startsWith("data:")
                    ? "Embedded resource"
                    : asset.source}
                </span>
              </div>
              <button
                title="Copy source"
                aria-label="Copy source"
                onClick={(event) => {
                  if (event.nativeEvent.isTrusted)
                    void copyText(asset.source).catch((error) =>
                      report(describe(error)),
                    );
                }}
              >
                <Clipboard size={14} />
              </button>
              <button
                title="Preview source"
                aria-label="Preview source"
                disabled={busy}
                onClick={(event) => {
                  if (!event.nativeEvent.isTrusted) return;
                  if (media && asset.element instanceof HTMLMediaElement) {
                    asset.element.scrollIntoView({ block: "center" });
                    if (asset.element.paused)
                      void asset.element
                        .play()
                        .catch((error) => report(describe(error)));
                    else asset.element.pause();
                  } else
                    void run(async () => {
                      const blob = await getBlob(asset);
                      setPreview({
                        url: URL.createObjectURL(blob),
                        size: blob.size,
                        type: blob.type,
                        name: assetFileName(asset, blob, i),
                      });
                    });
                }}
              >
                <Eye size={14} />
              </button>
              <button
                title="Download source"
                aria-label="Download source"
                disabled={busy || job !== undefined}
                onClick={(event) => {
                  if (event.nativeEvent.isTrusted) void download(asset, i);
                }}
              >
                <Download size={14} />
              </button>
            </div>
          </li>
        ))}
      </ul>
      {visible && visible.length > 150 && (
        <p>Showing the first 150 sources. Search to narrow the list.</p>
      )}
      {!media && !!selected.length && (
        <button
          disabled={busy}
          onClick={(event) => {
            if (event.nativeEvent.isTrusted) void pack();
          }}
        >
          <Package size={15} /> Download ZIP ({selected.length})
        </button>
      )}
      {media && (
        <>
          <p>
            Preview plays the original page element. Downloads use its direct
            media source.
          </p>
          <div role="status">{progress}</div>
          {job !== undefined && (
            <button
              onClick={(event) => {
                if (event.nativeEvent.isTrusted)
                  void send({ kind: "media.cancel", id: job }).catch((error) =>
                    report(describe(error)),
                  );
              }}
            >
              Cancel download
            </button>
          )}
        </>
      )}
    </>
  );
}
