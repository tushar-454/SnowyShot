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
  type FigmaMode,
  figmaModes,
  type Tool,
  defaults,
  getSettings,
  setSettings as setStoredSettings,
  tools,
} from "../lib/settings";
import {
  bundledFont,
  copyCapture,
  copyText,
  describe,
  localFile,
  safeName,
  saveBlob,
} from "../lib/actions";
import { colorValue, pixelPicker } from "../lib/color";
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

type Work = { stage: string; percent?: number };
type Point = { x: number; y: number };
type Mode = "pick" | "single" | "multiple" | "region" | "element" | "pixels";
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
  x: Math.min(Math.max(point.x, 8), Math.max(8, innerWidth - 71)),
  y: Math.min(Math.max(point.y, 8), Math.max(8, innerHeight - 60)),
});
const screenshotName = (shot: Shot) =>
  `snowyshot-${shot.width}x${shot.height}.${shot.blob.type.split("/")[1] || "png"}`;

async function copyShot(shot: Shot) {
  if (!navigator.clipboard || typeof ClipboardItem === "undefined")
    throw new Error(
      "Image clipboard needs a secure page. Save the image instead.",
    );
  await navigator.clipboard.write([
    new ClipboardItem({ "image/png": shot.png }),
  ]);
}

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
            void copyShot(shot).then(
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
  const [lastMode, setLastMode] = useState<FigmaMode>("full");
  const lastModeRef = useRef<FigmaMode>("full");
  const [settings, setSettings] = useState<Settings>(defaults);
  const [collapsed, collapse] = useState(false);
  const [position, setPosition] = useState(() => ({
    x: Math.max(8, innerWidth - 71),
    y: 64,
  }));
  const positionRef = useRef(position);
  const drag = useRef<{ origin: Point; position: Point }>(null);
  const active = useRef<AbortController | null>(null);
  const discardStatus = useRef(false);
  const selectionSession = useRef(0);
  const [mode, setMode] = useState<Mode>();
  const [hover, setHover] = useState<Element>();
  const [selected, select] = useState<Element[]>([]);
  const [regionBox, setRegionBox] = useState<Rect>();
  const [capture, setCapture] = useState<Capture>();
  const [shot, setShot] = useState<Shot>();
  const [menu, setMenu] = useState<"Figma" | "Screenshot" | "Color">();
  const [details, showDetails] = useState(false);
  const [copyNeeded, needCopy] = useState(false);
  const [sample, setSample] = useState<string>();
  const dropper = useRef<AbortController | null>(null);
  const [work, setWork] = useState<Work>();
  const [message, report] = useState("");
  const [commands, setCommands] = useState<chrome.commands.Command[]>([]);
  const [tooltip, setTooltip] = useState<{ label: string; top: number }>();
  const [fonts, showFonts] = useState(false);
  const startRegion = useRef<Point | null>(null);
  const regionSurface = useRef<HTMLDivElement>(null);
  const rail = useRef<HTMLDivElement>(null);
  const [railHeight, setRailHeight] = useState(0);

  useEffect(() => {
    const changed = (
      changes?: Record<string, chrome.storage.StorageChange>,
      area?: string,
    ) => {
      if (changes && area !== "local") return;
      const mode = changes?.lastFigmaMode?.newValue;
      if (figmaModes.some((item) => item === mode)) {
        lastModeRef.current = mode as FigmaMode;
        setLastMode(lastModeRef.current);
      }
      if (changes && !changes.settings) return;
      void getSettings().then(setSettings, (error) => report(describe(error)));
    };
    changed();
    void chrome.storage.local.get(["toolbarPosition", "lastFigmaMode"]).then(
      ({ toolbarPosition, lastFigmaMode }) => {
        if (figmaModes.some((mode) => mode === lastFigmaMode)) {
          lastModeRef.current = lastFigmaMode as FigmaMode;
          setLastMode(lastModeRef.current);
        }
        if (
          toolbarPosition &&
          typeof toolbarPosition === "object" &&
          "x" in toolbarPosition &&
          "y" in toolbarPosition &&
          typeof toolbarPosition.x === "number" &&
          typeof toolbarPosition.y === "number" &&
          Number.isFinite(toolbarPosition.x) &&
          Number.isFinite(toolbarPosition.y)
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
      dropper.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    let live = true;
    void send({ kind: "shortcuts" }).then(
      (commands) => {
        if (live) setCommands(commands);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [open]);

  useEffect(() => {
    if (!selected.length && !hover) return;
    const observer = new MutationObserver(() => {
      if (hover && !hover.isConnected) setHover(undefined);
      if (selected.some((element) => !element.isConnected))
        select(selected.filter((element) => element.isConnected));
    });
    observer.observe(document, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [selected, hover]);

  useEffect(() => {
    if (
      !message ||
      work ||
      !/^(CSS copied|Color copied:|Copied |Image copied|Screenshot download started|Asset download started)/.test(
        message,
      )
    )
      return;
    const timer = setTimeout(() => report(""), 10_000);
    return () => clearTimeout(timer);
  }, [message, work]);

  useEffect(() => {
    if (!rail.current) return;
    const observer = new ResizeObserver((entries) =>
      setRailHeight(entries[0]?.contentRect.height ?? 0),
    );
    observer.observe(rail.current);
    return () => observer.disconnect();
  }, [open]);

  const cancel = useCallback(() => {
    selectionSession.current++;
    active.current?.abort(new DOMException("Capture cancelled.", "AbortError"));
    dropper.current?.abort();
    dropper.current = null;
    setMode(undefined);
    setHover(undefined);
    setRegionBox(undefined);
    select([]);
    setMenu(undefined);
    setTooltip(undefined);
    startRegion.current = null;
  }, []);

  const close = useCallback(() => {
    discardStatus.current = true;
    cancel();
    showDetails(false);
    setSample(undefined);
    setCapture(undefined);
    setShot(undefined);
    report("");
    toggle(false);
    if (tool === "Responsive" || tool === "Screenshot")
      void send({ kind: "emulate", device: null }).catch(() => {});
  }, [cancel, toggle, tool]);

  const switchTool = useCallback(
    (next: Tool) => {
      if (active.current && next !== "Settings") return false;
      if (
        (tool === "Responsive" || tool === "Screenshot") &&
        next !== "Responsive" &&
        next !== "Screenshot"
      ) {
        void send({ kind: "emulate", device: null }).catch((error) =>
          report(describe(error)),
        );
      }
      if (next === "Settings") {
        void chrome.runtime
          .openOptionsPage()
          .catch((error) => report(describe(error)));
        return false;
      }
      cancel();
      showDetails(false);
      showFonts(false);
      report("");
      collapse(false);
      toggle(true, next);
      return true;
    },
    [cancel, toggle, tool],
  );

  const rememberMode = useCallback((next: FigmaMode) => {
    if (lastModeRef.current === next) return;
    lastModeRef.current = next;
    setLastMode(next);
    void chrome.storage.local
      .set({ lastFigmaMode: next })
      .catch((error) => report(describe(error)));
  }, []);
  const begin = useCallback(
    (next: Mode) => {
      if (next === "single" || next === "multiple") rememberMode(next);
      setHover(undefined);
      setRegionBox(undefined);
      select([]);
      setMode(next);
      setMenu(undefined);
      report("");
    },
    [rememberMode],
  );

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
      discardStatus.current = false;
      setWork({ stage: initial });
      report("");
      try {
        await operation(controller.signal);
      } catch (error) {
        if (!discardStatus.current)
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
    (fullPage: boolean, elements: Element[] = selected) => {
      if (active.current) return;
      if (fullPage) rememberMode("full");
      setMenu(undefined);
      setTooltip(undefined);
      showDetails(false);
      needCopy(false);
      select([]);
      setMode(undefined);
      setHover(undefined);
      setCapture(undefined);
      void task("Analyzing webpage", async (signal) => {
        const preferences = await getSettings();
        signal.throwIfAborted();
        const roots = fullPage
          ? [document.body || document.documentElement]
          : elements.filter((element) => element.isConnected);
        if (!roots.length)
          throw new Error("Select an element that is still on the page.");
        const engine = new SnowyEngine();
        const result = await engine.capture({
          roots,
          fullPage,
          signal,
          bundledFont,
          autoLayout: preferences.autoLayout,
          localFile:
            preferences.localAssets && location.protocol === "file:"
              ? localFile
              : undefined,
          progress: (stage, percent) => setWork({ stage, percent }),
        });
        signal.throwIfAborted();
        setCapture(result);
        setWork({ stage: "Copying Figma design", percent: 100 });
        let feedback: string;
        try {
          await copyCapture(result);
          feedback = "Copied to Figma. Ready to paste.";
        } catch {
          signal.throwIfAborted();
          needCopy(true);
          showDetails(true);
          feedback =
            "Clipboard unavailable. Focus this tab and use Copy to Figma.";
        }
        signal.throwIfAborted();
        report(feedback);
        if (preferences.history) {
          try {
            await send({
              kind: "capture.save",
              scene: result.scene,
              bytes: toBase64(result.bytes),
            });
          } catch (error) {
            report(`${feedback} History could not save it. ${describe(error)}`);
          }
        }
      });
    },
    [rememberMode, selected, task],
  );

  const makeScreenshot = useCallback(
    (kind: "viewport" | "full" | "crop", rect?: Rect) => {
      if (active.current) return;
      setMode(undefined);
      setMenu(undefined);
      setTooltip(undefined);
      showDetails(false);
      setHover(undefined);
      select([]);
      setRegionBox(undefined);
      setShot(undefined);
      void task("Capturing screenshot", async (signal) => {
        const preferences = await getSettings();
        signal.throwIfAborted();
        const result = await screenshot(host, kind, rect, preferences, signal);
        signal.throwIfAborted();
        setShot(result);
        if (preferences.screenshotOutput === "download") {
          saveBlob(result.blob, screenshotName(result));
          report("Screenshot download started.");
        } else if (preferences.screenshotOutput === "copy") {
          try {
            await copyShot(result);
            signal.throwIfAborted();
            report("Image copied.");
          } catch (error) {
            signal.throwIfAborted();
            showDetails(true);
            report(
              `Could not copy the image. Save it or retry. ${describe(error)}`,
            );
          }
        } else showDetails(true);
      });
    },
    [host, task],
  );

  const screenshotElement = useCallback(
    (element: Element) => {
      const box = element.getBoundingClientRect();
      const x = Math.max(0, box.x + scrollX);
      const y = Math.max(0, box.y + scrollY);
      const width = box.right + scrollX - x;
      const height = box.bottom + scrollY - y;
      if (width < 1 || height < 1) {
        report("The element has no visible area. Select another element.");
        return;
      }
      makeScreenshot("crop", { x, y, width, height });
    },
    [makeScreenshot],
  );

  const copyColor = useCallback(
    (value: string) => {
      const formatted = colorValue(value, settings.colorFormat);
      const session = selectionSession.current;
      setSample(value);
      void copyText(formatted).then(
        () => {
          if (selectionSession.current === session)
            report(`Color copied: ${formatted}`);
        },
        (error) => {
          if (selectionSession.current !== session) return;
          showDetails(true);
          report(describe(error));
        },
      );
    },
    [settings.colorFormat],
  );

  const pickColor = () => {
    const Picker = pixelPicker();
    if (!Picker) {
      begin("pick");
      return;
    }
    const controller = new AbortController();
    dropper.current = controller;
    setMode("pixels");
    void new Picker()
      .open({ signal: controller.signal })
      .then(
        ({ sRGBHex }) => {
          if (!controller.signal.aborted) copyColor(sRGBHex);
        },
        (error) => {
          if (
            controller.signal.aborted ||
            (error as Error).name === "AbortError"
          )
            return;
          begin("pick");
          report(
            "Pixel picker unavailable. Click an element to sample its text color.",
          );
        },
      )
      .finally(() => {
        if (dropper.current !== controller) return;
        dropper.current = null;
        setMode((mode) => (mode === "pixels" ? undefined : mode));
      });
  };

  useEffect(
    () =>
      listen((action) => {
        if (action === "toggle" && open) {
          close();
          return;
        }
        if (action === "open" || action === "toggle") {
          toggle(true);
          collapse(false);
          return;
        }
        if (action === "cancel") {
          cancel();
          return;
        }
        if (action === "screenshot" || action === "screenshot-full") {
          if (switchTool("Screenshot"))
            makeScreenshot(action === "screenshot" ? "viewport" : "full");
          return;
        }
        if (
          action === "inspect" ||
          action === "measure" ||
          action === "color"
        ) {
          const next =
            action === "inspect"
              ? "Inspect"
              : action === "measure"
                ? "Measure"
                : "Color";
          if (switchTool(next)) begin("pick");
          return;
        }
        if (!switchTool("Figma")) return;
        if (action === "capture") makeCapture(true);
        else begin("single");
      }),
    [
      listen,
      open,
      close,
      switchTool,
      makeCapture,
      makeScreenshot,
      begin,
      cancel,
      toggle,
    ],
  );

  useEffect(() => {
    if (!open) return;
    const shortcut = (event: KeyboardEvent) => {
      if (!event.isTrusted) return;
      if (event.key === "Escape") {
        if (mode || active.current || selected.length || menu || details) {
          event.preventDefault();
          event.stopPropagation();
          cancel();
          showDetails(false);
          host.shadowRoot
            ?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')
            ?.focus();
        } else if (event.composedPath().includes(host)) close();
      } else if (
        !event.repeat &&
        !event.isComposing &&
        !event.ctrlKey &&
        !event.metaKey &&
        event.altKey &&
        event.shiftKey &&
        event.key.toUpperCase() === settings.shortcut &&
        !event
          .composedPath()
          .some(
            (node) =>
              node instanceof Element &&
              (node.matches("input,textarea,select,[role=textbox]") ||
                (node instanceof HTMLElement && node.isContentEditable)),
          )
      ) {
        if (!switchTool("Figma")) return;
        event.preventDefault();
        event.stopPropagation();
        begin("single");
      }
    };
    window.addEventListener("keydown", shortcut, true);
    return () => window.removeEventListener("keydown", shortcut, true);
  }, [
    begin,
    cancel,
    close,
    details,
    host,
    menu,
    mode,
    open,
    selected.length,
    settings.shortcut,
    switchTool,
  ]);

  useEffect(() => {
    if (!open || !mode || mode === "pixels") return;
    let frame = 0;
    const point = (event: PointerEvent) => ({
      x: event.clientX,
      y: event.clientY,
    });
    const stop = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const withinControls = (event: Event) => {
      const path = event.composedPath();
      return (
        path.includes(host) &&
        (!regionSurface.current || !path.includes(regionSurface.current))
      );
    };
    const move = (event: PointerEvent) => {
      if (!event.isTrusted || withinControls(event)) return;
      const position = point(event);
      const element = mode === "region" ? undefined : deepTarget(event);
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (mode === "region") {
          if (startRegion.current)
            setRegionBox(region(startRegion.current, position));
        } else setHover(element);
      });
    };
    const down = (event: PointerEvent) => {
      if (!event.isTrusted || event.button !== 0 || withinControls(event))
        return;
      stop(event);
      if (mode === "region") {
        startRegion.current = point(event);
        regionSurface.current?.setPointerCapture(event.pointerId);
      }
    };
    const up = (event: PointerEvent) => {
      if (
        !event.isTrusted ||
        event.button !== 0 ||
        withinControls(event) ||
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
      if (!event.isTrusted || event.button !== 0 || withinControls(event))
        return;
      stop(event);
      const element = deepTarget(event);
      if (!element || mode === "region") return;
      if (mode === "element") {
        screenshotElement(element);
      } else if (mode === "single") {
        makeCapture(false, [element]);
      } else if (mode === "multiple") {
        select((elements) =>
          elements.includes(element)
            ? elements.filter((item) => item !== element)
            : [...elements, element].slice(-32),
        );
      } else if (tool === "Measure") {
        select([element]);
        setHover(undefined);
      } else {
        select([element]);
        setMode(undefined);
        setHover(undefined);
        if (tool === "Color") copyColor(getComputedStyle(element).color);
      }
    };
    const resetDrag = () => {
      startRegion.current = null;
      setRegionBox(undefined);
    };
    window.addEventListener("pointercancel", resetDrag, true);
    window.addEventListener("blur", resetDrag);
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("click", click, true);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointercancel", resetDrag, true);
      window.removeEventListener("blur", resetDrag);
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("click", click, true);
    };
  }, [
    copyColor,
    host,
    makeCapture,
    makeScreenshot,
    mode,
    open,
    screenshotElement,
    tool,
  ]);

  if (!open) return null;
  const y = Math.max(8, Math.min(position.y, innerHeight - railHeight - 16));
  const panelBeforeRail = position.x > innerWidth / 2;
  const panelWidth = Math.min(
    334,
    panelBeforeRail ? position.x - 16 : innerWidth - position.x - 79,
  );
  const besideRail = panelBeforeRail
    ? Math.max(8, position.x - panelWidth - 8)
    : position.x + 71;
  const pinned =
    !mode && tool === "Inspect"
      ? selected.at(-1)?.getBoundingClientRect()
      : undefined;
  const farEdge = panelBeforeRail ? 8 : innerWidth - panelWidth - 8;
  const panelLeft =
    pinned &&
    pinned.right > besideRail &&
    pinned.left < besideRail + panelWidth &&
    (pinned.left >= farEdge + panelWidth || pinned.right <= farEdge)
      ? farEdge
      : besideRail;
  const pickInstructions = {
    region: "Drag to capture an area.",
    element: "Click an element to screenshot it.",
    single: "Click an element to copy it to Figma.",
    multiple: "Click elements to add or remove them, then finish.",
    pixels: "Pick a pixel or press Escape.",
    pick:
      tool === "Measure"
        ? selected.length
          ? "Hover to measure from the reference. Click to move it."
          : "Click a reference element, then hover over another."
        : tool === "Color"
          ? "Click an element to copy its text color."
          : tool === "Contrast"
            ? "Click an element to check its text contrast."
            : "Hover to inspect. Click to pin and copy.",
  };
  const panelVisible =
    details ||
    menu ||
    work ||
    message ||
    mode ||
    selected.length ||
    ["Contrast", "Responsive", "Assets", "Media"].includes(tool);
  const preferredMode =
    settings.figmaMode === "last" ? lastMode : settings.figmaMode;
  const primaryFigma = {
    full: "Capture full page to Figma",
    single: "Capture element to Figma",
    multiple: "Capture multiple elements to Figma",
  }[preferredMode];

  const activate = (item: Tool) => {
    if (!switchTool(item)) return;
    if (item === "Figma") {
      if (preferredMode === "full") makeCapture(true);
      else begin(preferredMode);
    } else if (item === "Screenshot") makeScreenshot("viewport");
    else if (item === "Color") pickColor();
    else if (["Inspect", "Measure", "Typography", "Contrast"].includes(item))
      begin("pick");
  };

  const showActions = (item: typeof menu) => {
    if (!item || active.current) return;
    if (menu === item) {
      setMenu(undefined);
      return;
    }
    if (switchTool(item)) setMenu(item);
  };

  return (
    <div className="ss-app" data-theme={settings.theme}>
      {mode === "region" && (
        <div
          ref={regionSurface}
          className="ss-region-surface"
          aria-hidden="true"
        />
      )}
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
        onPointerOver={(event) => {
          if (drag.current) return;
          const button = (event.target as Element).closest("button");
          const label = button?.dataset.tooltip;
          if (button && label)
            setTooltip({ label, top: button.getBoundingClientRect().top });
        }}
        onPointerLeave={() => setTooltip(undefined)}
        onFocus={(event) => {
          const label = event.target.dataset.tooltip;
          if (label)
            setTooltip({
              label,
              top: event.target.getBoundingClientRect().top,
            });
        }}
        onBlur={() => setTooltip(undefined)}
        style={{
          left: position.x,
          top: y,
          maxHeight: Math.max(0, innerHeight - 16),
        }}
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
            setTooltip(undefined);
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
        {!collapsed && (
          <div className="ss-tools" onScroll={() => setTooltip(undefined)}>
            {tools
              .filter((item) => !settings.hidden.includes(item))
              .map((item) => {
                const Icon = glyphs[item];
                const split =
                  item === "Figma" || item === "Screenshot" || item === "Color";
                const name =
                  item === "Figma"
                    ? primaryFigma
                    : item === "Screenshot"
                      ? "Screenshot viewport"
                      : item === "Color"
                        ? "Pick color"
                        : item;
                const command = {
                  Figma:
                    preferredMode === "full"
                      ? "capture-page"
                      : preferredMode === "single"
                        ? "select-element"
                        : "",
                  Screenshot: "capture-viewport",
                  Inspect: "inspect",
                  Measure: "measure",
                  Color: "",
                }[
                  item as
                    "Figma" | "Screenshot" | "Inspect" | "Measure" | "Color"
                ];
                const shortcut = commands.find(
                  (entry) => entry.name === command,
                )?.shortcut;
                const label = [name, shortcut].filter(Boolean).join(" · ");
                return (
                  <div key={item} className={split ? "ss-split" : "ss-tool"}>
                    <button
                      aria-label={name}
                      data-tooltip={label}
                      title={label}
                      aria-pressed={tool === item && !!panelVisible}
                      disabled={!!work && item !== "Settings"}
                      onClick={(event) => {
                        if (event.nativeEvent.isTrusted) activate(item);
                      }}
                    >
                      <Icon size={17} />
                    </button>
                    {split && (
                      <button
                        className="ss-more"
                        aria-label={`${item} actions`}
                        data-tooltip={
                          item === "Figma"
                            ? `Figma actions · Alt+Shift+${settings.shortcut} selects one element`
                            : `${item} actions`
                        }
                        title={`${item} actions`}
                        aria-expanded={menu === item}
                        disabled={!!work}
                        onClick={(event) => {
                          if (event.nativeEvent.isTrusted) showActions(item);
                        }}
                      >
                        <ChevronDown size={12} />
                      </button>
                    )}
                  </div>
                );
              })}
          </div>
        )}
        <button
          title={collapsed ? "Expand toolbar" : "Collapse toolbar"}
          aria-label={collapsed ? "Expand toolbar" : "Collapse toolbar"}
          onClick={() => {
            if (!collapsed) {
              cancel();
              if (tool === "Responsive" || tool === "Screenshot")
                void send({ kind: "emulate", device: null }).catch((error) =>
                  report(describe(error)),
                );
            }
            collapse(!collapsed);
          }}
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

      {tooltip && (
        <div
          className="ss-tooltip"
          role="tooltip"
          style={{
            left: panelBeforeRail ? undefined : position.x + 68,
            right: panelBeforeRail ? innerWidth - position.x + 5 : undefined,
            top: Math.max(8, Math.min(tooltip.top, innerHeight - 55)),
            maxWidth: Math.min(230, panelWidth),
          }}
        >
          {tooltip.label}
        </div>
      )}
      {!collapsed && !!panelVisible && (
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
          <div className="ss-content">
            {mode && (
              <div className="ss-notice" role="status">
                {pickInstructions[mode]}
                <div className="ss-row">
                  {mode === "multiple" && (
                    <button
                      className="ss-primary"
                      disabled={!selected.length}
                      onClick={(event) => {
                        if (event.nativeEvent.isTrusted) makeCapture(false);
                      }}
                    >
                      Capture selection ({selected.length})
                    </button>
                  )}
                  <button onClick={cancel}>Cancel selection</button>
                </div>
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
              <div className="ss-notice">
                <span role="status">{message}</span>
                <div className="ss-row">
                  {capture && tool === "Figma" && !details && (
                    <button onClick={() => showDetails(true)}>
                      Capture details
                    </button>
                  )}
                  {shot && tool === "Screenshot" && !details && (
                    <button onClick={() => showDetails(true)}>
                      Image actions
                    </button>
                  )}
                  {sample && tool === "Color" && !details && (
                    <button onClick={() => showDetails(true)}>
                      Color formats
                    </button>
                  )}
                  <button
                    aria-label="Dismiss notification"
                    title="Dismiss notification"
                    onClick={() => report("")}
                  >
                    <X size={14} />
                  </button>
                </div>
              </div>
            )}
            {tool === "Figma" && (
              <>
                {menu === "Figma" && (
                  <div className="ss-action-list">
                    <button
                      onClick={(event) => {
                        if (event.nativeEvent.isTrusted) makeCapture(true);
                      }}
                    >
                      Full page
                    </button>
                    <button onClick={() => begin("single")}>
                      <ScanLine size={15} /> Select one element
                    </button>
                    <button onClick={() => begin("multiple")}>
                      Select multiple elements
                    </button>
                    <label className="ss-field">
                      Primary Figma action
                      <select
                        value={settings.figmaMode}
                        onChange={(event) => {
                          if (!event.nativeEvent.isTrusted) return;
                          const figmaMode = event.target
                            .value as Settings["figmaMode"];
                          void getSettings()
                            .then((settings) =>
                              setStoredSettings({ ...settings, figmaMode }),
                            )
                            .catch((error) => report(describe(error)));
                        }}
                      >
                        <option value="full">Full page</option>
                        <option value="single">Single element</option>
                        <option value="multiple">Multiple elements</option>
                        <option value="last">Repeat last mode</option>
                      </select>
                    </label>
                  </div>
                )}
                {capture && (details || menu === "Figma") && (
                  <div className="ss-result">
                    <strong>{capture.scene.title}</strong>
                    <span>
                      {capture.scene.counts.layers} layers ·{" "}
                      {capture.scene.frames.length} frame(s)
                    </span>
                    <div className="ss-row">
                      <button
                        className={copyNeeded ? "ss-primary" : undefined}
                        onClick={(event) => {
                          if (event.nativeEvent.isTrusted)
                            void copyCapture(capture).then(
                              () => {
                                needCopy(false);
                                report("Copied to Figma. Ready to paste.");
                              },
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
                hover={hover}
                tool={tool}
                contextual={
                  tool === "Inspect"
                    ? (element) => (
                        <div className="ss-row">
                          <button
                            onClick={(event) => {
                              if (
                                event.nativeEvent.isTrusted &&
                                switchTool("Figma")
                              )
                                makeCapture(false, [element]);
                            }}
                          >
                            Copy to Figma
                          </button>
                          <button
                            onClick={(event) => {
                              if (
                                event.nativeEvent.isTrusted &&
                                switchTool("Screenshot")
                              )
                                screenshotElement(element);
                            }}
                          >
                            Screenshot element
                          </button>
                        </div>
                      )
                    : undefined
                }
                pick={() => begin("pick")}
                report={report}
              />
            )}
            {(tool === "Contrast" ||
              (tool === "Color" && (details || menu === "Color"))) && (
              <ColorPanel
                key={tool}
                selected={selected.at(-1)}
                checkContrast={tool === "Contrast"}
                sample={sample}
                format={settings.colorFormat}
                pick={() => begin("pick")}
                pickPixel={() => {
                  cancel();
                  pickColor();
                }}
                report={report}
              />
            )}
            {tool === "Typography" && (
              <details
                onToggle={(event) => showFonts(event.currentTarget.open)}
              >
                <summary>Font sources</summary>
                {fonts && (
                  <AssetsPanel
                    media={false}
                    initialFilter="Font"
                    report={report}
                  />
                )}
              </details>
            )}
            {["Assets", "Media"].includes(tool) && (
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
                  if (!switchTool("Screenshot")) return;
                  makeScreenshot("viewport");
                }}
              />
            )}
            {tool === "Screenshot" && (
              <>
                {menu === "Screenshot" && (
                  <div className="ss-action-list">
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
                          if (event.nativeEvent.isTrusted)
                            makeScreenshot("full");
                        }}
                      >
                        <FileImage size={15} /> Full page
                      </button>
                    </div>
                    <div className="ss-row">
                      <button disabled={!!work} onClick={() => begin("region")}>
                        Select area
                      </button>
                      <button
                        disabled={!!work}
                        onClick={() => begin("element")}
                      >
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
                    <details>
                      <summary>Screenshot preferences</summary>
                      <label className="ss-field">
                        After capture
                        <select
                          value={settings.screenshotOutput}
                          onChange={(event) => {
                            if (!event.nativeEvent.isTrusted) return;
                            const screenshotOutput = event.target
                              .value as Settings["screenshotOutput"];
                            void getSettings()
                              .then((settings) =>
                                setStoredSettings({
                                  ...settings,
                                  screenshotOutput,
                                }),
                              )
                              .catch((error) => report(describe(error)));
                          }}
                        >
                          <option value="preview">Preview</option>
                          <option value="download">Download</option>
                          <option value="copy">Copy image</option>
                        </select>
                      </label>
                      <button
                        onClick={(event) => {
                          if (event.nativeEvent.isTrusted)
                            switchTool("Settings");
                        }}
                      >
                        Image format and quality
                      </button>
                    </details>
                  </div>
                )}
                {shot && (details || menu === "Screenshot") && (
                  <ShotPreview shot={shot} report={report} />
                )}
              </>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
