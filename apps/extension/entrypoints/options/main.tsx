import { openArchive } from "../../lib/archive-import";
import { useCallback, useEffect, useState, useRef } from "react";
import { createRoot } from "react-dom/client";
import JSZip from "jszip";
import { exportCapture, embeddedImages } from "@snowyshot/engine/archive";
import {
  db,
  clearCaptures,
  deleteCapture,
  libraryBytes,
  readCapture,
  storeCapture,
} from "../../lib/db";
import { describe, safeName, saveBlob } from "../../lib/actions";
import {
  defaults,
  getSettings,
  setSettings,
  settingsSchema,
  colorFormats,
  type Settings,
  tools,
} from "../../lib/settings";
import "../../ui.css";

const entries = () => db.captures.orderBy("created").reverse().toArray();

function Options() {
  const [settings, setLocal] = useState(defaults);
  const [history, setHistory] = useState<Awaited<ReturnType<typeof entries>>>(
    [],
  );
  const [size, setSize] = useState(0);
  const [message, report] = useState("");
  const [file, setFile] = useState(false);
  const [downloads, setDownloads] = useState(false);
  const [busy, setBusy] = useState(false);
  const sequence = useRef(Promise.resolve());

  const refresh = useCallback(async () => {
    const [rows, bytes] = await Promise.all([entries(), libraryBytes()]);
    setHistory(rows);
    setSize(bytes);
  }, []);
  async function permissions() {
    const [files, media] = await Promise.all([
      chrome.extension.isAllowedFileSchemeAccess(),
      chrome.permissions.contains({ permissions: ["downloads"] }),
    ]);
    setFile(files);
    setDownloads(media);
  }
  useEffect(() => {
    void getSettings().then(setLocal, (error) => report(describe(error)));
    void refresh().catch((error) => report(describe(error)));
    void permissions().catch((error) => report(describe(error)));
    const refreshPermissions = () => {
      void permissions().catch((error) => report(describe(error)));
    };
    window.addEventListener("focus", refreshPermissions);
    return () => window.removeEventListener("focus", refreshPermissions);
  }, [refresh]);

  const update = (next: Settings) => {
    setLocal(next);
    sequence.current = sequence.current
      .catch(() => {})
      .then(() => setSettings(next));
    void sequence.current.catch((error) => report(describe(error)));
  };
  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    report("");
    try {
      await task();
    } catch (error) {
      report(describe(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ss-app ss-options" data-theme={settings.theme}>
      <header className="ss-intro">
        <img src="/icons/logo.svg" alt="" />
        <div>
          <h1>SnowyShot settings</h1>
          <p>Version {chrome.runtime.getManifest().version} · MIT license</p>
        </div>
      </header>
      <main>
        {message && (
          <div className="ss-notice ss-library" role="status">
            {message}
          </div>
        )}
        <section className="ss-card">
          <h2>Appearance and shortcuts</h2>
          <label className="ss-field">
            Theme
            <select
              aria-label="Theme"
              value={settings.theme}
              onChange={(event) =>
                update({
                  ...settings,
                  theme: event.target.value as Settings["theme"],
                })
              }
            >
              <option value="system">System</option>
              <option value="light">Light</option>
              <option value="dark">Dark</option>
            </select>
          </label>
          <div className="ss-row" aria-label="Visible toolbar tools">
            {tools.map((tool) => (
              <label className="ss-check" key={tool}>
                <input
                  type="checkbox"
                  checked={!settings.hidden.includes(tool)}
                  onChange={(event) =>
                    update({
                      ...settings,
                      hidden: event.target.checked
                        ? settings.hidden.filter((item) => item !== tool)
                        : [...settings.hidden, tool],
                    })
                  }
                />
                {tool}
              </label>
            ))}
          </div>
          <label className="ss-field">
            Capture element shortcut while toolbar is open (Alt + Shift +
            letter)
            <input
              maxLength={1}
              pattern="[A-Z]"
              value={settings.shortcut}
              onChange={(event) => {
                const shortcut = event.target.value.toUpperCase();
                if (/^[A-Z]$/.test(shortcut)) update({ ...settings, shortcut });
              }}
            />
          </label>
          <p>
            Change browser-wide shortcuts in the Extensions keyboard shortcuts
            page.
          </p>
        </section>
        <section className="ss-card">
          <h2>Capture and screenshot</h2>
          <label className="ss-check">
            <input
              type="checkbox"
              checked={settings.autoLayout}
              onChange={(event) =>
                update({ ...settings, autoLayout: event.target.checked })
              }
            />{" "}
            Infer Figma auto layout
          </label>
          <label className="ss-check">
            <input
              type="checkbox"
              checked={settings.history}
              onChange={(event) =>
                update({ ...settings, history: event.target.checked })
              }
            />{" "}
            Keep captures in the local library
          </label>
          <label className="ss-field">
            History retention
            <select
              value={settings.retention}
              onChange={(event) =>
                update({ ...settings, retention: Number(event.target.value) })
              }
            >
              {[5, 10, 20, 50, 100].map((value) => (
                <option key={value}>{value}</option>
              ))}
              {![5, 10, 20, 50, 100].includes(settings.retention) && (
                <option>{settings.retention}</option>
              )}
            </select>
          </label>
          <label className="ss-field">
            Primary Figma action
            <select
              value={settings.figmaMode}
              onChange={(event) =>
                update({
                  ...settings,
                  figmaMode: event.target.value as Settings["figmaMode"],
                })
              }
            >
              <option value="full">Full page</option>
              <option value="single">Single element</option>
              <option value="multiple">Multiple elements</option>
              <option value="last">Repeat last mode</option>
            </select>
          </label>
          <label className="ss-field">
            Color copy format
            <select
              value={settings.colorFormat}
              onChange={(event) =>
                update({
                  ...settings,
                  colorFormat: event.target.value as Settings["colorFormat"],
                })
              }
            >
              {colorFormats.map((format) => (
                <option key={format}>{format}</option>
              ))}
            </select>
          </label>
          <label className="ss-field">
            Screenshot output
            <select
              value={settings.screenshotOutput}
              onChange={(event) =>
                update({
                  ...settings,
                  screenshotOutput: event.target
                    .value as Settings["screenshotOutput"],
                })
              }
            >
              <option value="preview">Preview</option>
              <option value="download">Download</option>
              <option value="copy">Copy image</option>
            </select>
          </label>
          <label className="ss-field">
            Screenshot format
            <select
              value={settings.format}
              onChange={(event) =>
                update({
                  ...settings,
                  format: event.target.value as Settings["format"],
                })
              }
            >
              <option value="png">PNG</option>
              <option value="jpeg">JPEG</option>
              <option value="webp">WebP</option>
            </select>
          </label>
          <label className="ss-field">
            JPEG / WebP quality ({settings.quality}%)
            <input
              type="range"
              min={10}
              max={100}
              value={settings.quality}
              onChange={(event) =>
                update({ ...settings, quality: Number(event.target.value) })
              }
            />
          </label>
          <label className="ss-check">
            <input
              type="checkbox"
              checked={settings.highResolution}
              onChange={(event) =>
                update({ ...settings, highResolution: event.target.checked })
              }
            />{" "}
            Preserve device pixel ratio
          </label>
        </section>
        <section className="ss-card">
          <h2>Permissions and privacy</h2>
          <p>
            File URL access is {file ? "enabled" : "disabled"}. Open Extensions
            → SnowyShot → Details → Allow access to file URLs.
          </p>
          <label className="ss-check">
            <input
              type="checkbox"
              checked={settings.localAssets}
              onChange={(event) =>
                update({ ...settings, localAssets: event.target.checked })
              }
            />{" "}
            Read local file assets during capture
          </label>
          <button
            onClick={() =>
              void run(async () => {
                const request: chrome.permissions.Permissions = {
                  permissions: ["downloads"],
                };
                if (downloads) await chrome.permissions.remove(request);
                else if (!(await chrome.permissions.request(request)))
                  report("Download controls permission was declined.");
                await permissions();
              })
            }
          >
            {downloads
              ? "Remove download controls"
              : "Enable download controls"}
          </button>
          <p>
            Capture uses rendered content and locally accessible resources.
            Direct media downloads use Chromium’s download manager and may
            contact the media server.
          </p>
        </section>
        <section className="ss-card">
          <h2>Settings backup</h2>
          <button
            onClick={() =>
              saveBlob(
                new Blob([JSON.stringify(settings, null, 2)], {
                  type: "application/json",
                }),
                "snowyshot-settings.json",
              )
            }
          >
            Export settings
          </button>
          <label className="ss-field">
            Import settings
            <input
              type="file"
              accept=".json,application/json"
              onChange={(event) => {
                const input = event.currentTarget;
                const file = input.files?.[0];
                input.value = "";
                if (!file) return;
                void run(async () => {
                  if (file.size > 20_000)
                    throw new Error("Settings file exceeds the size limit.");
                  const imported = settingsSchema.parse(
                    JSON.parse(await file.text()),
                  );
                  update(imported);
                  await sequence.current;
                  report("Settings imported.");
                });
              }}
            />
          </label>
        </section>
        <section className="ss-card ss-library">
          <h2>Capture library</h2>
          <p>
            {history.length} capture(s) · {(size / 1024).toFixed(1)} KB of
            unique design data
          </p>
          <div className="ss-row">
            <label className="ss-field">
              Import .snowyshot
              <input
                type="file"
                accept=".snowyshot"
                disabled={busy}
                onChange={(event) => {
                  const input = event.currentTarget;
                  const file = input.files?.[0];
                  input.value = "";
                  if (!file) return;
                  void run(async () => {
                    await storeCapture(
                      await openArchive(file),
                      settings.retention,
                    );
                    await refresh();
                    report("Capture imported.");
                  });
                }}
              />
            </label>
            <button
              disabled={busy || !history.length}
              onClick={() => {
                if (window.confirm("Delete every local capture?"))
                  void run(async () => {
                    await clearCaptures();
                    await refresh();
                  });
              }}
            >
              Clear history
            </button>
          </div>
          {history.map(({ id, scene, size }) => (
            <article className="ss-entry" key={id}>
              <strong>{scene.title}</strong>
              <p>
                {new Date(scene.created).toLocaleString()} ·{" "}
                {scene.counts.layers} layers · {(size / 1024).toFixed(1)} KB
              </p>
              <details>
                <summary>Capture details</summary>
                {scene.frames.map((frame, i) => (
                  <p key={i}>
                    {frame.name} · {frame.width} × {frame.height}
                  </p>
                ))}
                {scene.fonts.map((font, i) => (
                  <p key={i}>
                    {font.family} · {font.weight} · {font.resolution}
                  </p>
                ))}
                {scene.warnings.map((warning) => (
                  <p key={warning}>{warning}</p>
                ))}
              </details>
              <div className="ss-row">
                <button
                  disabled={busy}
                  onClick={() => {
                    if (
                      !navigator.clipboard ||
                      typeof ClipboardItem === "undefined"
                    ) {
                      report(
                        "Clipboard access is unavailable in this browser.",
                      );
                      return;
                    }
                    const html = readCapture(id).then(async (capture) => {
                      const { clipboardHtml } =
                        await import("@snowyshot/engine/clipboard");
                      return new Blob([clipboardHtml(capture.bytes)], {
                        type: "text/html",
                      });
                    });
                    void run(async () => {
                      await navigator.clipboard.write([
                        new ClipboardItem({ "text/html": html }),
                      ]);
                      report("Figma design copied.");
                    });
                  }}
                >
                  Copy to Figma
                </button>
                <button
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      saveBlob(
                        await exportCapture(await readCapture(id)),
                        `${safeName(scene.title)}.snowyshot`,
                      );
                    })
                  }
                >
                  Export capture
                </button>
                <button
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      const capture = await readCapture(id);
                      const images = embeddedImages(capture.bytes);
                      if (!images.size)
                        throw new Error(
                          "This capture has no embedded raster images.",
                        );
                      const zip = new JSZip();
                      for (const [name, blob] of images)
                        zip.file(name, await blob.arrayBuffer());
                      saveBlob(
                        await zip.generateAsync({ type: "blob" }),
                        `${safeName(scene.title)}-assets.zip`,
                      );
                    })
                  }
                >
                  Export images
                </button>
                <button
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await deleteCapture(id);
                      await refresh();
                    })
                  }
                >
                  Delete capture
                </button>
              </div>
            </article>
          ))}
        </section>
      </main>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Options />);
