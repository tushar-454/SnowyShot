import { toBase64 } from "@snowyshot/engine/bytes";
import { useCallback, useEffect, useRef, useState } from "react";
import { create } from "zustand";
import {
  AudioLines,
  Camera,
  ChevronDown,
  ChevronUp,
  Clipboard,
  Download,
  FileImage,
  Layers3,
  GripVertical,
  Image as ImageIcon,
  Monitor,
  MousePointer2,
  Pipette,
  Ruler,
  ScanLine,
  Settings2,
  Snowflake,
  SunMoon,
  Type,
  X,
} from "lucide-react";
import { SnowyEngine, type Capture } from "@snowyshot/engine";
import { exportCapture } from "@snowyshot/engine/archive";
import { type Action, type Rect, send } from "../lib/messages";
import {
  type Settings,
  type Tool,
  defaults,
  getSettings,
  tools,
} from "../lib/settings";
import {
  bundledFont,
  copyCapture,
  describe,
  localFile,
  safeName,
  saveBlob,
} from "../lib/actions";
import { deepTarget } from "../lib/inspect";
import { region, screenshot } from "../lib/screenshot";
import { AssetsPanel } from "./AssetsPanel";
import { ColorPanel } from "./ColorPanel";
import { Highlights, Inspector } from "./Inspector";
import { Responsive } from "./Responsive";

const glyphs = {
  Figma: Layers3,
  Inspect: MousePointer2,
  Measure: Ruler,
  Assets: ImageIcon,
  Typography: Type,
  Color: Pipette,
  Contrast: SunMoon,
  Responsive: Monitor,
  Screenshot: Camera,
  Media: AudioLines,
  Settings: Settings2,
};

type Work = { stage: string; percent: number };
type Point = { x: number; y: number };
type Mode = "pick" | "multiple" | "region" | "element";
type Shot = Awaited<ReturnType<typeof screenshot>>;
const useToolbar = create<{
  open: boolean;
  tool: Tool;
  toggle: (open: boolean, tool?: Tool) => void;
}>((set) => ({
  open: false,
  tool: "Figma",
  toggle: (open, tool) => set((state) => ({ open, tool: tool ?? state.tool })),
}));
const clamp = (point: Point) => ({
  x: Math.min(Math.max(point.x, 8), Math.max(8, innerWidth - 54)),
  y: Math.min(Math.max(point.y, 8), Math.max(8, innerHeight - 60)),
});
const screenshotName = (shot: Shot) =>
  `snowyshot-${shot.width}x${shot.height}.${shot.blob.type.split("/")[1] || "png"}`;

function ShotPreview({
  shot,
  report,
}: {
  shot: Shot;
  report: (message: string) => void;
}) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const objectUrl = URL.createObjectURL(shot.blob);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [shot]);
  return (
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
            if (event.nativeEvent.isTrusted)
              saveBlob(shot.blob, screenshotName(shot));
          }}
        >
          <Download size={15} /> Save image
        </button>
        <button
          onClick={(event) => {
            if (!event.nativeEvent.isTrusted) return;
            if (!navigator.clipboard) {
              report(
                "Image clipboard requires a secure webpage. Save the image to copy it from your system.",
              );
              return;
            }
            void navigator.clipboard
              .write([new ClipboardItem({ "image/png": shot.png })])
              .then(
                () => report("Image copied."),
                (error) => report(describe(error)),
              );
          }}
        >
          <Clipboard size={15} /> Copy image
        </button>
      </div>
    </div>
  );
}

export function Toolbar({
  host,
  listen,
}: {
  host: HTMLElement;
  listen: (handler: (action: Action) => void) => () => void;
}) {
  const { open, tool, toggle } = useToolbar();
  const [settings, setSettings] = useState<Settings>(defaults);
  const [collapsed, collapse] = useState(false);
  const [position, setPosition] = useState(() => ({
    x: Math.max(8, innerWidth - 60),
    y: 64,
  }));
  const positionRef = useRef(position);
  const drag = useRef<{ origin: Point; position: Point }>(null);
  const active = useRef<AbortController | null>(null);
  const [mode, setMode] = useState<Mode>();
  const [hover, setHover] = useState<Element>();
  const [selected, select] = useState<Element[]>([]);
  const [regionBox, setRegionBox] = useState<Rect>();
  const [capture, setCapture] = useState<Capture>();
  const [shot, setShot] = useState<Shot>();
  const [work, setWork] = useState<Work>();
  const [message, report] = useState("");
  const startRegion = useRef<Point | null>(null);
  const rail = useRef<HTMLDivElement>(null);
  const [railHeight, setRailHeight] = useState(0);

  useEffect(() => {
    const changed = () => {
      void getSettings().then(setSettings, (error) => report(describe(error)));
    };
    changed();
    void chrome.storage.local.get("toolbarPosition").then(
      ({ toolbarPosition }) => {
        if (
          toolbarPosition &&
          typeof toolbarPosition === "object" &&
          "x" in toolbarPosition &&
          "y" in toolbarPosition &&
          typeof toolbarPosition.x === "number" &&
          typeof toolbarPosition.y === "number"
        ) {
          const point = clamp({ x: toolbarPosition.x, y: toolbarPosition.y });
          positionRef.current = point;
          setPosition(point);
        }
      },
      (error) => report(describe(error)),
    );
    chrome.storage.onChanged.addListener(changed);
    const resize = () => setPosition(clamp(positionRef.current));
    window.addEventListener("resize", resize);
    return () => {
      window.removeEventListener("resize", resize);
      chrome.storage.onChanged.removeListener(changed);
      active.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!rail.current) return;
    const observer = new ResizeObserver((entries) =>
      setRailHeight(entries[0]?.contentRect.height ?? 0),
    );
    observer.observe(rail.current);
    return () => observer.disconnect();
  }, [open]);

  const cancel = useCallback(() => {
    active.current?.abort(new DOMException("Capture cancelled.", "AbortError"));
    setMode(undefined);
    setHover(undefined);
    setRegionBox(undefined);
    startRegion.current = null;
  }, []);

  const close = useCallback(() => {
    cancel();
    select([]);
    setCapture(undefined);
    setShot(undefined);
    report("");
    toggle(false);
    void send({ kind: "emulate", device: null }).catch(() => {});
  }, [cancel, toggle]);

  const switchTool = useCallback(
    (next: Tool) => {
      if (tool === "Responsive" && next !== "Responsive") {
        void send({ kind: "emulate", device: null }).catch((error) =>
          report(describe(error)),
        );
      }
      if (next === "Settings") {
        void chrome.runtime
          .openOptionsPage()
          .catch((error) => report(describe(error)));
        return;
      }
      cancel();
      select([]);
      report("");
      collapse(false);
      toggle(true, next);
    },
    [cancel, toggle, tool],
  );

  const begin = useCallback((next: Mode) => {
    setHover(undefined);
    setRegionBox(undefined);
    select([]);
    setMode(next);
    report("");
  }, []);

  const task = useCallback(
    async (
      initial: string,
      operation: (signal: AbortSignal) => Promise<void>,
    ) => {
      if (active.current) {
        report("A capture is already in progress.");
        return;
      }
      const controller = new AbortController();
      active.current = controller;
      setWork({ stage: initial, percent: 5 });
      report("");
      try {
        await operation(controller.signal);
      } catch (error) {
        report(
          controller.signal.aborted ? "Capture cancelled." : describe(error),
        );
      } finally {
        active.current = null;
        setWork(undefined);
      }
    },
    [],
  );

  const makeCapture = useCallback(
    (fullPage: boolean) => {
      setMode(undefined);
      setHover(undefined);
      setCapture(undefined);
      void task("Analyzing webpage", async (signal) => {
        const roots = fullPage
          ? [document.body || document.documentElement]
          : selected.filter((element) => element.isConnected);
        if (!roots.length)
          throw new Error("Select an element that is still on the page.");
        const engine = new SnowyEngine();
        const result = await engine.capture({
          roots,
          fullPage,
          signal,
          bundledFont,
          autoLayout: settings.autoLayout,
          localFile:
            settings.localAssets && location.protocol === "file:"
              ? localFile
              : undefined,
          progress: (stage, percent) => setWork({ stage, percent }),
        });
        signal.throwIfAborted();
        setCapture(result);
        if (settings.history) {
          try {
            await send({
              kind: "capture.save",
              scene: result.scene,
              bytes: toBase64(result.bytes),
            });
          } catch (error) {
            report(
              `Capture ready. History could not save it. ${describe(error)}`,
            );
          }
        }
      });
    },
    [selected, settings, task],
  );

  const makeScreenshot = useCallback(
    (kind: "viewport" | "full" | "crop", rect?: Rect) => {
      setMode(undefined);
      setHover(undefined);
      setRegionBox(undefined);
      setShot(undefined);
      void task("Capturing screenshot", async (signal) => {
        const result = await screenshot(host, kind, rect, settings, signal);
        setShot(result);
      });
    },
    [host, settings, task],
  );

  useEffect(
    () =>
      listen((action) => {
        if (action === "open") {
          toggle(true);
          collapse(false);
          return;
        }
        if (action === "cancel") {
          cancel();
          return;
        }
        if (action === "screenshot") {
          switchTool("Screenshot");
          makeScreenshot("viewport");
          return;
        }
        switchTool("Figma");
        if (action === "capture") makeCapture(true);
        else begin("multiple");
      }),
    [listen, switchTool, makeCapture, makeScreenshot, begin, cancel, toggle],
  );

  useEffect(() => {
    if (!open) return;
    const shortcut = (event: KeyboardEvent) => {
      if (!event.isTrusted) return;
      if (event.key === "Escape") {
        if (mode || active.current) {
          event.stopPropagation();
          cancel();
        } else if (event.composedPath().includes(host)) close();
      } else if (
        event.altKey &&
        event.shiftKey &&
        event.key.toUpperCase() === settings.shortcut &&
        !event
          .composedPath()
          .some(
            (node) =>
              node instanceof Element &&
              node.matches("input,textarea,[contenteditable]"),
          )
      ) {
        event.preventDefault();
        switchTool("Figma");
        begin("multiple");
      }
    };
    window.addEventListener("keydown", shortcut, true);
    return () => window.removeEventListener("keydown", shortcut, true);
  }, [begin, cancel, close, host, mode, open, settings.shortcut, switchTool]);

  useEffect(() => {
    if (!open || !mode) return;
    const point = (event: PointerEvent) => ({
      x: event.clientX,
      y: event.clientY,
    });
    const stop = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const move = (event: PointerEvent) => {
      if (event.composedPath().includes(host)) return;
      if (mode === "region") {
        if (startRegion.current)
          setRegionBox(region(startRegion.current, point(event)));
      } else setHover(deepTarget(event));
    };
    const down = (event: PointerEvent) => {
      if (
        !event.isTrusted ||
        event.button !== 0 ||
        event.composedPath().includes(host)
      )
        return;
      stop(event);
      if (mode === "region") startRegion.current = point(event);
    };
    const up = (event: PointerEvent) => {
      if (
        !event.isTrusted ||
        event.button !== 0 ||
        event.composedPath().includes(host) ||
        mode !== "region" ||
        !startRegion.current
      )
        return;
      stop(event);
      const area = region(startRegion.current, point(event));
      startRegion.current = null;
      if (area.width < 2 || area.height < 2) {
        setRegionBox(undefined);
        return;
      }
      makeScreenshot("crop", {
        ...area,
        x: area.x + scrollX,
        y: area.y + scrollY,
      });
    };
    const click = (event: MouseEvent) => {
      if (
        !event.isTrusted ||
        event.button !== 0 ||
        event.composedPath().includes(host)
      )
        return;
      stop(event);
      const element = deepTarget(event);
      if (!element || mode === "region") return;
      if (mode === "element") {
        const box = element.getBoundingClientRect();
        const x = Math.max(0, box.x + scrollX);
        const y = Math.max(0, box.y + scrollY);
        makeScreenshot("crop", {
          x,
          y,
          width: box.right + scrollX - x,
          height: box.bottom + scrollY - y,
        });
      } else if (mode === "multiple") {
        select((elements) =>
          elements.includes(element)
            ? elements.filter((item) => item !== element)
            : [...elements, element].slice(-32),
        );
        if (!event.shiftKey) {
          setMode(undefined);
          setHover(undefined);
        }
      } else if (tool === "Measure") {
        select((elements) => [...elements, element].slice(-2));
        if (selected.length) {
          setMode(undefined);
          setHover(undefined);
        }
      } else {
        select([element]);
        setMode(undefined);
        setHover(undefined);
      }
    };
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("click", click, true);
    return () => {
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("click", click, true);
    };
  }, [host, makeScreenshot, mode, open, selected.length, tool]);

  if (!open) return null;
  const y = Math.max(8, Math.min(position.y, innerHeight - railHeight - 16));
  const panelBeforeRail = position.x > innerWidth / 2;
  const panelWidth = Math.min(
    334,
    panelBeforeRail ? position.x - 16 : innerWidth - position.x - 60,
  );
  const panelLeft = panelBeforeRail
    ? Math.max(8, position.x - panelWidth - 8)
    : position.x + 52;
  const pickInstructions =
    mode === "region"
      ? "Drag to select an area."
      : mode === "multiple"
        ? "Shift-click to add more, then click the last element."
        : mode
          ? "Click a page element to select it."
          : "";

  return (
    <div className="ss-app" data-theme={settings.theme}>
      <Highlights hover={hover} selected={selected} tool={tool} />
      {regionBox && (
        <div
          className="ss-region"
          style={{
            left: regionBox.x,
            top: regionBox.y,
            width: regionBox.width,
            height: regionBox.height,
          }}
        />
      )}
      <div
        className="ss-rail"
        ref={rail}
        role="toolbar"
        aria-label="SnowyShot tools"
        style={{ left: position.x, top: y }}
      >
        <button
          className="ss-brand"
          title="Move toolbar with arrow keys or drag"
          aria-label="Move toolbar"
          onKeyDown={(event) => {
            const keys: Record<string, Point> = {
              ArrowLeft: { x: -12, y: 0 },
              ArrowRight: { x: 12, y: 0 },
              ArrowUp: { x: 0, y: -12 },
              ArrowDown: { x: 0, y: 12 },
            };
            const delta = keys[event.key];
            if (!delta) return;
            event.preventDefault();
            const next = clamp({ x: position.x + delta.x, y: y + delta.y });
            positionRef.current = next;
            setPosition(next);
            void chrome.storage.local.set({ toolbarPosition: next });
          }}
          onPointerDown={(event) => {
            if (!event.isTrusted || event.button !== 0) return;
            drag.current = {
              origin: { x: event.clientX, y: event.clientY },
              position: { x: position.x, y },
            };
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            if (!drag.current) return;
            const { origin, position } = drag.current;
            const next = clamp({
              x: position.x + event.clientX - origin.x,
              y: position.y + event.clientY - origin.y,
            });
            positionRef.current = next;
            setPosition(next);
          }}
          onLostPointerCapture={() => {
            drag.current = null;
            void chrome.storage.local.set({
              toolbarPosition: positionRef.current,
            });
          }}
        >
          <Snowflake size={19} />
          <GripVertical size={10} />
        </button>
        {!collapsed &&
          tools
            .filter((item) => !settings.hidden.includes(item))
            .map((item) => {
              const Icon = glyphs[item];
              return (
                <button
                  key={item}
                  aria-label={item}
                  title={item}
                  aria-pressed={tool === item}
                  onClick={(event) => {
                    if (event.nativeEvent.isTrusted) switchTool(item);
                  }}
                >
                  <Icon size={17} />
                </button>
              );
            })}
        <button
          title={collapsed ? "Expand toolbar" : "Collapse toolbar"}
          aria-label={collapsed ? "Expand toolbar" : "Collapse toolbar"}
          onClick={() => collapse(!collapsed)}
        >
          {collapsed ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
        </button>
        <button
          title="Close SnowyShot"
          aria-label="Close SnowyShot"
          onClick={close}
        >
          <X size={16} />
        </button>
      </div>

      {!collapsed && (
        <section
          className="ss-panel"
          aria-label={`${tool} panel`}
          style={{
            left: panelLeft,
            top: y,
            width: panelWidth,
            maxHeight: innerHeight - y - 8,
          }}
        >
          <header className="ss-header">
            <div>
              <span className="ss-subtitle">SnowyShot</span>
              <h2>{tool === "Figma" ? "Capture to Figma" : tool}</h2>
            </div>
            <Snowflake size={19} aria-hidden="true" />
          </header>
          <div className="ss-content">
            {pickInstructions && (
              <div className="ss-notice" role="status">
                {pickInstructions}{" "}
                <button onClick={cancel}>Cancel selection</button>
              </div>
            )}
            {work && (
              <div className="ss-progress">
                <div role="status">{work.stage}</div>
                <progress value={work.percent} max={100} />
                <button onClick={cancel}>Cancel capture</button>
              </div>
            )}
            {message && (
              <div className="ss-notice" role="status">
                {message}
              </div>
            )}
            {tool === "Figma" && (
              <>
                <div className="ss-row">
                  <button
                    className="ss-primary"
                    disabled={!!work}
                    onClick={(event) => {
                      if (event.nativeEvent.isTrusted) makeCapture(true);
                    }}
                  >
                    <Layers3 size={16} /> Full page
                  </button>
                  <button disabled={!!work} onClick={() => begin("multiple")}>
                    <ScanLine size={16} /> Select elements
                  </button>
                </div>
                {!!selected.length && (
                  <button
                    disabled={!!work}
                    onClick={(event) => {
                      if (event.nativeEvent.isTrusted) makeCapture(false);
                    }}
                  >
                    Capture selection ({selected.length})
                  </button>
                )}
                {capture && (
                  <div className="ss-result">
                    <strong>{capture.scene.title}</strong>
                    <span>
                      {capture.scene.counts.layers} layers ·{" "}
                      {capture.scene.frames.length} frame(s)
                    </span>
                    <div className="ss-row">
                      <button
                        className="ss-primary"
                        onClick={(event) => {
                          if (event.nativeEvent.isTrusted)
                            void copyCapture(capture).then(
                              () => report("Figma design copied."),
                              (error) => report(describe(error)),
                            );
                        }}
                      >
                        <Clipboard size={15} /> Copy to Figma
                      </button>
                      <button
                        onClick={(event) => {
                          if (event.nativeEvent.isTrusted)
                            void exportCapture(capture).then(
                              (blob) => {
                                saveBlob(
                                  blob,
                                  `${safeName(capture.scene.title)}.snowyshot`,
                                );
                              },
                              (error) => report(describe(error)),
                            );
                        }}
                      >
                        <Download size={15} /> Save
                      </button>
                    </div>
                    {!!capture.scene.warnings.length && (
                      <details>
                        <summary>
                          {capture.scene.warnings.length} conversion warning(s)
                        </summary>
                        <ul>
                          {capture.scene.warnings.map((warning) => (
                            <li key={warning}>{warning}</li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </div>
                )}
              </>
            )}
            {["Inspect", "Measure", "Typography"].includes(tool) && (
              <Inspector
                key={tool}
                selected={selected}
                tool={tool}
                pick={() => begin("pick")}
                report={report}
              />
            )}
            {["Color", "Contrast"].includes(tool) && (
              <ColorPanel
                key={tool}
                selected={selected.at(-1)}
                checkContrast={tool === "Contrast"}
                pick={() => begin("pick")}
                report={report}
              />
            )}
            {["Assets", "Typography", "Media"].includes(tool) && (
              <AssetsPanel
                key={tool}
                media={tool === "Media"}
                report={report}
              />
            )}
            {tool === "Responsive" && (
              <Responsive
                report={report}
                screenshot={() => {
                  toggle(true, "Screenshot");
                  makeScreenshot("viewport");
                }}
              />
            )}
            {tool === "Screenshot" && (
              <>
                <div className="ss-row">
                  <button
                    className="ss-primary"
                    disabled={!!work}
                    onClick={(event) => {
                      if (event.nativeEvent.isTrusted)
                        makeScreenshot("viewport");
                    }}
                  >
                    <Camera size={15} /> Viewport
                  </button>
                  <button
                    disabled={!!work}
                    onClick={(event) => {
                      if (event.nativeEvent.isTrusted) makeScreenshot("full");
                    }}
                  >
                    <FileImage size={15} /> Full page
                  </button>
                </div>
                <div className="ss-row">
                  <button disabled={!!work} onClick={() => begin("region")}>
                    Select area
                  </button>
                  <button disabled={!!work} onClick={() => begin("element")}>
                    Select element
                  </button>
                  <button
                    onClick={(event) => {
                      if (event.nativeEvent.isTrusted)
                        void send({ kind: "emulate", device: null }).then(
                          () => report("Original viewport restored."),
                          (error) => report(describe(error)),
                        );
                    }}
                  >
                    Restore viewport
                  </button>
                </div>
                {shot && <ShotPreview shot={shot} report={report} />}
              </>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
