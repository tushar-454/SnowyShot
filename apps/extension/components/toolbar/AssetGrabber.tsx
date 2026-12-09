import { useEffect, useMemo, useState, type RefObject } from "react";
import { Copy, Download, ExternalLink, Film } from "lucide-react";
import { discoverAssets, type Asset } from "../../lib/assets";
import { downloadAsset, readAsset, zipAssets } from "../../lib/asset-actions";
import { copyText, describe, saveBlob } from "../../lib/actions";
import { AssetThumbnail } from "../AssetsPanel";
import { Popover } from "./Popover";

type Tab = "SVG" | "IMG" | "Video" | "All";
const tabs: Tab[] = ["SVG", "IMG", "Video", "All"];
const inTab = (asset: Asset, tab: Tab) =>
  tab === "All"
    ? asset.kind !== "Font"
    : tab === "SVG"
      ? asset.kind === "SVG"
      : tab === "IMG"
        ? asset.kind === "Image"
        : asset.kind === "Video";

export function AssetGrabber({
  dock,
  onClose,
  report,
}: {
  dock: RefObject<HTMLDivElement | null>;
  onClose: () => void;
  report: (message: string) => void;
}) {
  const [assets, setAssets] = useState<Asset[]>();
  const [tab, setTab] = useState<Tab>("All");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [lifetime] = useState(() => new AbortController());
  useEffect(() => () => lifetime.abort(), [lifetime]);

  useEffect(() => {
    const controller = new AbortController();
    void Promise.all([
      discoverAssets(controller.signal, false),
      discoverAssets(controller.signal, true),
    ]).then(
      ([images, media]) => {
        const all = [...images, ...media];
        setAssets(all);
        const first = tabs.find(
          (item) => item !== "All" && all.some((asset) => inTab(asset, item)),
        );
        if (first) setTab(first);
      },
      (error) => {
        if (!controller.signal.aborted) report(describe(error));
      },
    );
    return () => controller.abort();
  }, [report]);

  const counts = useMemo(
    () =>
      Object.fromEntries(
        tabs.map((item) => [
          item,
          assets?.filter((asset) => inTab(asset, item)).length ?? 0,
        ]),
      ) as Record<Tab, number>,
    [assets],
  );
  const visible = useMemo(
    () => (assets ?? []).filter((asset) => inTab(asset, tab)).slice(0, 120),
    [assets, tab],
  );
  const chosen = (assets ?? []).filter((asset) => picked.has(asset.id));
  const everything =
    visible.length > 0 && visible.every((a) => picked.has(a.id));

  const run = async (task: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await task();
    } catch (error) {
      if (!lifetime.signal.aborted) report(describe(error));
    } finally {
      if (!lifetime.signal.aborted) setBusy(false);
    }
  };
  const save = (list: Asset[]) =>
    run(async () => {
      const [only] = list;
      if (list.length === 1 && only) {
        const result = await downloadAsset(only, 0, lifetime.signal);
        report(
          "job" in result
            ? "Download started in the browser."
            : "Asset download started.",
        );
        return;
      }
      const { blob, failed } = await zipAssets(list, lifetime.signal);
      saveBlob(blob, "snowyshot-assets.zip");
      report(
        failed
          ? `ZIP download started. ${failed} asset(s) could not be exported.`
          : "Asset ZIP download started.",
      );
    });
  const copy = (asset: Asset) =>
    run(async () => {
      const inline = asset.source === "Inline SVG";
      await copyText(
        inline
          ? await (await readAsset(asset, lifetime.signal)).text()
          : asset.source,
      );
      report(inline ? "SVG copied." : "Source URL copied.");
    });
  const open = (asset: Asset) =>
    run(async () => {
      if (/^https?:/i.test(asset.source)) {
        window.open(asset.source, "_blank", "noopener,noreferrer");
        return;
      }
      const blob = await readAsset(asset, lifetime.signal);
      const url = URL.createObjectURL(blob);
      window.open(url, "_blank", "noopener,noreferrer");
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    });

  return (
    <Popover
      dock={dock}
      anchor="dock"
      width={650}
      label="Asset Grabber"
      title="Asset Grabber"
      subtitle="Export Images, Icons & Video"
      onClose={onClose}
      className="sb-assets"
      actions={
        <div className="sb-tabs" role="tablist" aria-label="Asset type">
          {tabs.map((item) => (
            <button
              key={item}
              role="tab"
              aria-selected={tab === item}
              onClick={() => setTab(item)}
            >
              {item} ({counts[item]})
            </button>
          ))}
        </div>
      }
    >
      {!assets && <p role="status">Scanning the displayed page…</p>}
      {assets && visible.length === 0 && (
        <p className="sb-empty">No supported assets in this tab.</p>
      )}
      <ul className="sb-grid" aria-busy={!assets}>
        {visible.map((asset, index) => (
          <li
            key={asset.id}
            className={picked.has(asset.id) ? "sb-thumb on" : "sb-thumb"}
            title={asset.source}
          >
            <input
              type="checkbox"
              aria-label={`Select ${asset.kind} ${index + 1}`}
              checked={picked.has(asset.id)}
              onChange={(event) =>
                setPicked((previous) => {
                  const next = new Set(previous);
                  if (event.target.checked) next.add(asset.id);
                  else next.delete(asset.id);
                  return next;
                })
              }
            />
            {asset.kind === "Video" || asset.kind === "Audio" ? (
              <Film size={22} aria-hidden="true" />
            ) : (
              <AssetThumbnail asset={asset} size={96} />
            )}
            <span className="sb-thumb-actions">
              <button
                aria-label="Download"
                title="Download"
                disabled={busy}
                onClick={(event) => {
                  if (event.nativeEvent.isTrusted) void save([asset]);
                }}
              >
                <Download size={12} />
              </button>
              <button
                aria-label="Copy"
                title={asset.source === "Inline SVG" ? "Copy SVG" : "Copy URL"}
                disabled={busy}
                onClick={(event) => {
                  if (event.nativeEvent.isTrusted) void copy(asset);
                }}
              >
                <Copy size={12} />
              </button>
              <button
                aria-label="Open"
                title="Open in a new tab"
                disabled={busy}
                onClick={(event) => {
                  if (event.nativeEvent.isTrusted) void open(asset);
                }}
              >
                <ExternalLink size={12} />
              </button>
            </span>
          </li>
        ))}
      </ul>
      <footer className="sb-foot">
        <label>
          <input
            type="checkbox"
            checked={everything}
            disabled={!visible.length}
            onChange={(event) =>
              setPicked((previous) => {
                const next = new Set(previous);
                for (const asset of visible)
                  if (event.target.checked) next.add(asset.id);
                  else next.delete(asset.id);
                return next;
              })
            }
          />
          Select All
        </label>
        <button
          className="sb-download"
          disabled={!chosen.length || busy}
          onClick={(event) => {
            if (event.nativeEvent.isTrusted) void save(chosen);
          }}
        >
          <Download size={15} /> Download ({chosen.length})
        </button>
      </footer>
    </Popover>
  );
}
