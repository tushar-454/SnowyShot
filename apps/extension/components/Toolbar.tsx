import { extensionApi } from "../lib/extension-api";
import { toBase64 } from "@snowyshot/engine/bytes";
import { useCallback, useEffect, useRef, useState } from "react";
import { Clipboard, Download, X } from "lucide-react";
import { SnowyEngine, type Capture } from "@snowyshot/engine";
import { exportCapture } from "@snowyshot/engine/archive";
import { type Action, type Rect, emulation, send } from "../lib/messages";
import {
  type Settings,
  type Tool,
  defaults,
  getSettings,
  setSettings as setStoredSettings,
} from "../lib/settings";
import {
  bundledFont,
  copyCapture,
  copyImage,
  copyText,
  describe,
  localFile,
  safeName,
  saveBlob,
} from "../lib/actions";
import { colorValue, pixelPicker } from "../lib/color";
import { deepTarget } from "../lib/inspect";
import { region, screenshot } from "../lib/screenshot";
import { pageSnapshot } from "../lib/snapshot";
import { clearLocalFolder, openLocalFolder } from "../lib/local-folder";
import { AssetGrabber } from "./toolbar/AssetGrabber";
import { Bar } from "./toolbar/Bar";
import { ExtraPanel, type ExtraId } from "./toolbar/ExtraPanel";
import { fontFacts, hasText } from "./toolbar/geometry";
import { MoreMenu, type MoreChoice } from "./toolbar/MoreMenu";
import { FontTip, Highlights, MeasureOverlay } from "./toolbar/overlays";
import {
  type Device,
  Pill,
  type PillState,
  ResponsivePill,
  deviceLabel,
  presets,
} from "./toolbar/Pill";
import { Popover } from "./toolbar/Popover";
import { ResponsiveFrame } from "./toolbar/ResponsiveFrame";
import {
  ScreenshotMenu,
  ShotPreview,
  type ShotChoice,
} from "./toolbar/ShotPopovers";
import { type BarId, barItems } from "./toolbar/tools";

type Point = { x: number; y: number };
type Mode =
  "single" | "region" | "element" | "font" | "measure" | "pick" | "pixels";
type Active = BarId | ExtraId | null;
type Shot = Awaited<ReturnType<typeof screenshot>>;
type Outcome =
  | { kind: "copied" }
  | { kind: "done"; text: string }
  | { kind: "retry"; text: string }
  | { kind: "error"; text: string };
type Work = { stage: string; percent?: number };
type Frames = { html: string; notes: string[] };
export type ToolbarAction = Action | "local-folder-ready";

const screenshotName = (shot: Shot) =>
  `snowyshot-${shot.width}x${shot.height}.${shot.blob.type.split("/")[1] || "png"}`;
const extras: Active[] = [
  "inspect",
  "typography",
  "color",
  "contrast",
  "media",
  "tokens",
];
const isExtra = (active: Active): active is ExtraId => extras.includes(active);
const splitDevices = [
  { ...presets.mobile, label: "Mobile 375×812" },
  { ...presets.tablet, label: "Tablet 768×1024" },
  { ...presets.desktop, label: "Desktop 1440×900" },
];
const editable = "input,textarea,select,[role=textbox]";

/** Length of the exit animation; keep in step with `sb-leave` in the CSS. */
const leaveMs = 200;
const reducedMotion = () =>
  matchMedia("(prefers-reduced-motion: reduce)").matches;

export function Toolbar({
  host,
  listen,
  onClosed,
}: {
  host: HTMLElement;
  listen: (handler: (action: ToolbarAction) => void) => () => void;
  /** Called once the exit animation ends; the owner removes the toolbar. */
  onClosed: () => void;
}) {
  const [phase, setPhase] = useState<"open" | "closing">("open");
  const closing = useRef(false);
  const leaving = useRef<ReturnType<typeof setTimeout>>(undefined);
  const dock = useRef<HTMLDivElement>(null);
  const [settings, setSettings] = useState<Settings>(defaults);
  const [active, setActive] = useState<Active>(null);
  const [menu, setMenu] = useState<"more" | "shot" | "device" | null>(null);
  const [mode, setMode] = useState<Mode>();
  const [hover, setHover] = useState<Element>();
  const [selected, select] = useState<Element[]>([]);
  const [pointer, setPointer] = useState<Point>();
  const [regionBox, setRegionBox] = useState<Rect>();
  const [capture, setCapture] = useState<Capture>();
  const [details, showDetails] = useState(false);
  const [shot, setShot] = useState<Shot>();
  const [work, setWork] = useState<Work>();
  const [outcome, setOutcome] = useState<Outcome>();
  const [toast, report] = useState("");
  const [sample, setSample] = useState<string>();
  const [device, setDevice] = useState<Device>({
    kind: "mobile",
    ...presets.mobile,
  });
  const [frames, setFrames] = useState<Frames>();
  const [frameEls, setFrameEls] = useState<HTMLIFrameElement[]>([]);
  const job = useRef<AbortController | null>(null);
  const dropper = useRef<AbortController | null>(null);
  const discard = useRef(false);
  const session = useRef(0);
  const startRegion = useRef<Point | null>(null);
  const regionSurface = useRef<HTMLDivElement>(null);
  const lastFrame = useRef(0);
  // Tool visibility is written optimistically and serially, so quick toggles
  // never overwrite each other and storage echoes never flip the bar back.
  const hiddenNow = useRef<Tool[]>([]);
  const writes = useRef(0);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const load = useCallback(
    () =>
      getSettings().then(
        (loaded) => {
          if (import.meta.env.FIREFOX && !loaded.localAssets)
            clearLocalFolder();
          hiddenNow.current = loaded.hidden;
          setSettings(loaded);
        },
        (error) => report(describe(error)),
      ),
    [],
  );

  useEffect(() => {
    const changed = (
      changes?: Record<string, chrome.storage.StorageChange>,
      area?: string,
    ) => {
      if (changes && area !== "local") return;
      if (changes && !changes.settings) return;
      if (writes.current) return;
      void load();
    };
    changed();
    void extensionApi.storage.local.get("customViewport").then(
      ({ customViewport }) => {
        const parsed = emulation.safeParse(customViewport);
        if (parsed.success)
          setDevice((previous) =>
            previous.kind === "custom"
              ? { kind: "custom", ...parsed.data }
              : previous,
          );
      },
      () => {},
    );
    extensionApi.storage.onChanged.addListener(changed);
    return () => {
      extensionApi.storage.onChanged.removeListener(changed);
      job.current?.abort();
      dropper.current?.abort();
      clearTimeout(leaving.current);
    };
  }, [load]);

  useEffect(() => {
    if (!hover && !selected.length) return;
    const observer = new MutationObserver(() => {
      if (hover && !hover.isConnected) setHover(undefined);
      if (selected.some((element) => !element.isConnected))
        select(selected.filter((element) => element.isConnected));
    });
    observer.observe(document, { childList: true, subtree: true });
    for (const element of frameEls)
      if (element.contentDocument)
        observer.observe(element.contentDocument, {
          childList: true,
          subtree: true,
        });
    return () => observer.disconnect();
  }, [selected, hover, frameEls]);

  useEffect(() => {
    if (
      !toast ||
      work ||
      !/^(CSS copied|Color copied:|Copied |Image copied|Screenshot download started|Asset|ZIP|Font styles|Source URL|SVG copied|Download started|Token copied|Selector copied|Dimensions copied|CSS (declaration|value) copied|Capture cancelled)/.test(
        toast,
      )
    )
      return;
    const timer = setTimeout(() => report(""), 6000);
    return () => clearTimeout(timer);
  }, [toast, work]);

  // A finished capture shows its result for a moment, then the bar returns.
  const settle = useRef<() => void>(() => {});
  useEffect(() => {
    if (!outcome || (outcome.kind !== "copied" && outcome.kind !== "done"))
      return;
    const timer = setTimeout(() => settle.current(), 2200);
    return () => clearTimeout(timer);
  }, [outcome]);

  const clearPick = useCallback(() => {
    session.current++;
    dropper.current?.abort();
    dropper.current = null;
    setMode(undefined);
    setHover(undefined);
    setPointer(undefined);
    setRegionBox(undefined);
    select([]);
    startRegion.current = null;
  }, []);

  /** Leaves every tool: aborts work, drops overlays, closes popovers. */
  const exit = useCallback(() => {
    job.current?.abort(new DOMException("Capture cancelled.", "AbortError"));
    clearPick();
    setActive(null);
    setMenu(null);
    setOutcome(undefined);
    setWork(undefined);
    showDetails(false);
    setShot(undefined);
    setSample(undefined);
    setFrames(undefined);
    setFrameEls([]);
  }, [clearPick]);

  /**
   * Closes the extension on this page: every tool and overlay is released at
   * once, the bar animates out, then the owner removes the whole toolbar.
   */
  const close = useCallback(() => {
    if (closing.current) return;
    closing.current = true;
    discard.current = true;
    exit();
    report("");
    if (import.meta.env.FIREFOX) clearLocalFolder();
    else void send({ kind: "emulate", device: null }).catch(() => {});
    setPhase("closing");
    leaving.current = setTimeout(onClosed, reducedMotion() ? 0 : leaveMs);
  }, [exit, onClosed]);

  /** A new activation while the bar is leaving cancels the exit. */
  const reopen = useCallback(() => {
    if (!closing.current) return;
    clearTimeout(leaving.current);
    closing.current = false;
    discard.current = false;
    setPhase("open");
  }, []);

  const cancelPick = useCallback(() => {
    job.current?.abort(new DOMException("Capture cancelled.", "AbortError"));
    clearPick();
    setOutcome(undefined);
    setWork(undefined);
  }, [clearPick]);

  useEffect(() => {
    settle.current = () => {
      if (active === "responsive") setOutcome(undefined);
      else exit();
    };
  }, [active, exit]);

  const task = useCallback(
    async (
      initial: string,
      operation: (signal: AbortSignal) => Promise<void>,
    ) => {
      if (job.current) {
        report("A capture is already in progress.");
        return;
      }
      const controller = new AbortController();
      job.current = controller;
      discard.current = false;
      setWork({ stage: initial });
      setOutcome(undefined);
      report("");
      try {
        await operation(controller.signal);
      } catch (error) {
        if (controller.signal.aborted) {
          if (!discard.current) report("Capture cancelled.");
        } else if (!discard.current) {
          setOutcome({ kind: "error", text: describe(error) });
        }
      } finally {
        job.current = null;
        setWork(undefined);
      }
    },
    [],
  );

  const makeCapture = useCallback(
    (fullPage: boolean, elements: Element[]) => {
      if (job.current) return;
      setMenu(null);
      showDetails(false);
      clearPick();
      setCapture(undefined);
      void task("Analyzing webpage", async (signal) => {
        const preferences = await getSettings();
        signal.throwIfAborted();
        const roots = fullPage
          ? [elements[0] ?? document.body ?? document.documentElement]
          : elements.filter((element) => element.isConnected);
        if (!roots.length)
          throw new Error("Select an element that is still on the page.");
        const engine = new SnowyEngine();
        const result = await engine.capture({
          roots,
          fullPage,
          sourceLabel:
            location.protocol === "file:"
              ? "Local file"
              : location.hostname.replace(/^www\./i, "") || "Webpage",
          signal,
          bundledFont,
          autoLayout: preferences.autoLayout,
          localFile:
            preferences.localAssets && location.protocol === "file:"
              ? (url) => localFile(url, signal)
              : undefined,
          progress: (stage, percent) => setWork({ stage, percent }),
        });
        signal.throwIfAborted();
        setCapture(result);
        setWork({ stage: "Copying to clipboard", percent: 100 });
        let copied = true;
        try {
          await copyCapture(result);
        } catch {
          signal.throwIfAborted();
          copied = false;
        }
        signal.throwIfAborted();
        setOutcome(
          copied
            ? { kind: "copied" }
            : {
                kind: "retry",
                text: "Clipboard unavailable. Focus this tab, then retry.",
              },
        );
        if (preferences.history) {
          try {
            await send({
              kind: "capture.save",
              scene: result.scene,
              bytes: toBase64(result.bytes),
            });
          } catch (error) {
            report(`History could not save it. ${describe(error)}`);
          }
        }
      });
    },
    [clearPick, task],
  );

  const retryCopy = useCallback(() => {
    if (!capture) return;
    void copyCapture(capture).then(
      () => setOutcome({ kind: "copied" }),
      (error) =>
        setOutcome({
          kind: "retry",
          text: `Clipboard unavailable. ${describe(error)}`,
        }),
    );
  }, [capture]);

  const makeScreenshot = useCallback(
    (kind: "viewport" | "full" | "crop", rect?: Rect) => {
      if (job.current) return;
      setMenu(null);
      showDetails(false);
      clearPick();
      setShot(undefined);
      void task("Capturing screenshot", async (signal) => {
        const preferences = await getSettings();
        signal.throwIfAborted();
        const result = await screenshot(host, kind, rect, preferences, signal);
        signal.throwIfAborted();
        if (preferences.screenshotOutput === "download") {
          saveBlob(result.blob, screenshotName(result));
          setOutcome({ kind: "done", text: "Screenshot saved" });
        } else if (preferences.screenshotOutput === "copy") {
          try {
            await copyImage(result.png);
            signal.throwIfAborted();
            setOutcome({ kind: "copied" });
          } catch (error) {
            signal.throwIfAborted();
            setShot(result);
            report(
              `Could not copy the image. Save it or retry. ${describe(error)}`,
            );
            setOutcome(undefined);
          }
        } else {
          try {
            await send(
              {
                kind: "screenshot.open",
                png: toBase64(new Uint8Array(await result.png.arrayBuffer())),
                width: result.width,
                height: result.height,
              },
              40_000,
            );
            signal.throwIfAborted();
            setOutcome({
              kind: "done",
              text: "Screenshot opened in a new tab",
            });
          } catch (error) {
            signal.throwIfAborted();
            setShot(result);
            report(`Could not open the preview tab. ${describe(error)}`);
            setOutcome(undefined);
          }
        }
      });
    },
    [clearPick, host, task],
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
      const current = session.current;
      setSample(value);
      void copyText(formatted).then(
        () => {
          if (session.current === current) report(`Color copied: ${formatted}`);
        },
        (error) => {
          if (session.current === current) report(describe(error));
        },
      );
    },
    [settings.colorFormat],
  );

  const pickColor = useCallback(() => {
    const Picker = pixelPicker();
    const begin = () => {
      setMode("pick");
      report(
        "Pixel picker unavailable. Click an element to sample its text color.",
      );
    };
    if (!Picker) {
      setMode("pick");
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
          begin();
        },
      )
      .finally(() => {
        if (dropper.current !== controller) return;
        dropper.current = null;
        setMode((current) => (current === "pixels" ? undefined : current));
      });
  }, [copyColor]);

  const startResponsive = useCallback(
    (preferred?: Device) => {
      exit();
      try {
        const snapshot = pageSnapshot(document, new AbortController().signal);
        if (snapshot.notes.length) report(snapshot.notes.join(" "));
        setFrames(snapshot);
        setActive("responsive");
        if (preferred) setDevice(preferred);
      } catch (error) {
        report(describe(error));
      }
    },
    [exit],
  );

  const pickInFrame = useCallback(() => {
    clearPick();
    setOutcome(undefined);
    setMode("single");
  }, [clearPick]);

  const captureFrame = useCallback(() => {
    const body =
      frameEls[Math.min(lastFrame.current, frameEls.length - 1)]
        ?.contentDocument?.body;
    if (!body) {
      report("The frame is still loading.");
      return;
    }
    makeCapture(true, [body]);
  }, [frameEls, makeCapture]);

  const chooseDevice = useCallback(
    (next: Device) => {
      clearPick();
      setOutcome(undefined);
      setDevice(next);
      if (next.kind === "custom")
        void extensionApi.storage.local
          .set({
            customViewport: {
              width: next.width,
              height: next.height,
              deviceScaleFactor: 1,
              mobile: false,
            },
          })
          .catch(() => {});
    },
    [clearPick],
  );

  const toggleTool = useCallback(
    (tool: Tool, shown: boolean) => {
      const next = shown
        ? hiddenNow.current.filter((item) => item !== tool)
        : [...new Set([...hiddenNow.current, tool])];
      hiddenNow.current = next;
      setSettings((current) => ({ ...current, hidden: next }));
      writes.current++;
      queue.current = queue.current
        .then(async () =>
          setStoredSettings({
            ...(await getSettings()),
            hidden: hiddenNow.current,
          }),
        )
        .catch((error) => report(describe(error)))
        .finally(() => {
          if (--writes.current === 0) void load();
        });
      const names: Partial<Record<Tool, Active>> = {
        Responsive: "responsive",
        Assets: "assets",
        Font: "font",
        Measure: "measure",
        Screenshot: "screenshot",
      };
      if (!shown && names[tool] === active) exit();
    },
    [active, exit, load],
  );

  const activate = useCallback(
    (id: BarId, withShift = false, restart = false) => {
      if (job.current) return;
      if (id === "screenshot" && withShift) {
        const opening = menu !== "shot";
        exit();
        if (opening) setMenu("shot");
        return;
      }
      if (active === id && !restart && id !== "full" && id !== "screenshot") {
        exit();
        return;
      }
      exit();
      switch (id) {
        case "custom":
          setActive("custom");
          setMode("single");
          break;
        case "full":
          setActive("full");
          makeCapture(true, []);
          break;
        case "responsive":
          startResponsive();
          break;
        case "font":
          setActive("font");
          setMode("font");
          break;
        case "assets":
          setActive("assets");
          break;
        case "measure":
          setActive("measure");
          setMode("measure");
          break;
        case "screenshot":
          setActive("screenshot");
          makeScreenshot("viewport");
          break;
      }
    },
    [active, exit, makeCapture, makeScreenshot, menu, startResponsive],
  );

  const showExtra = useCallback(
    (id: ExtraId) => {
      exit();
      setActive(id);
      if (id === "color") pickColor();
      else if (id === "inspect" || id === "typography" || id === "contrast")
        setMode("pick");
    },
    [exit, pickColor],
  );

  const choose = useCallback(
    (choice: MoreChoice) => {
      if (choice === "settings") {
        setMenu(null);
        void extensionApi.runtime
          .openOptionsPage()
          .catch((error) => report(describe(error)));
      } else if (choice === "close") close();
      else if (choice === "local-folder") {
        setMenu(null);
        void openLocalFolder().catch((error) => report(describe(error)));
      } else if (choice === "details") {
        setMenu(null);
        showDetails(true);
      } else if (choice === "shots") {
        exit();
        setMenu("shot");
      } else showExtra(choice);
    },
    [close, exit, showExtra],
  );

  const shotChoice = useCallback(
    (choice: ShotChoice) => {
      setMenu(null);
      setActive("screenshot");
      if (choice === "viewport") makeScreenshot("viewport");
      else if (choice === "full") makeScreenshot("full");
      else {
        clearPick();
        setMode(choice === "area" ? "region" : "element");
      }
    },
    [clearPick, makeScreenshot],
  );

  useEffect(
    () =>
      listen((action) => {
        if (action === "local-folder-ready") {
          report("Page folder ready. Capture again to include its assets.");
          return;
        }
        if (action === "toggle" && !closing.current) {
          close();
          return;
        }
        if (action === "cancel") {
          exit();
          return;
        }
        reopen();
        if (action === "open" || action === "toggle") return;
        if (action === "screenshot" || action === "screenshot-full") {
          exit();
          setActive("screenshot");
          makeScreenshot(action === "screenshot" ? "viewport" : "full");
        } else if (action === "inspect" || action === "color")
          showExtra(action);
        else if (action === "measure") activate("measure", false, true);
        else if (action === "capture") activate("full", false, true);
        else activate("custom", false, true);
      }),
    [listen, close, reopen, exit, makeScreenshot, showExtra, activate],
  );

  useEffect(() => {
    const hidden = (id: BarId) => {
      const tool = barItems.find((item) => item.id === id)?.hides;
      return !!tool && settings.hidden.includes(tool);
    };
    const shortcut = (event: KeyboardEvent) => {
      if (!event.isTrusted) return;
      const inField = event
        .composedPath()
        .some(
          (node) =>
            node instanceof Element &&
            (node.matches(editable) ||
              (node instanceof HTMLElement && node.isContentEditable)),
        );
      if (event.key === "Escape") {
        if (
          menu ||
          mode ||
          job.current ||
          selected.length ||
          active ||
          outcome ||
          details ||
          shot ||
          toast
        ) {
          event.preventDefault();
          event.stopPropagation();
          if (menu) setMenu(null);
          else if (details) showDetails(false);
          else if (active === "responsive" && (mode || outcome || work))
            cancelPick();
          else if (toast && !active && !mode && !outcome) report("");
          else exit();
        } else if (!inField || event.composedPath().includes(host)) {
          // Nothing left to cancel: Esc closes the extension. The page still
          // sees this Esc, and typing in one of its fields never closes us.
          close();
        }
        return;
      }
      if (
        event.repeat ||
        event.isComposing ||
        event.ctrlKey ||
        event.metaKey ||
        inField
      )
        return;
      if (
        event.altKey &&
        event.shiftKey &&
        event.key.toUpperCase() === settings.shortcut
      ) {
        event.preventDefault();
        event.stopPropagation();
        activate("custom");
        return;
      }
      if (event.altKey || event.shiftKey) return;
      const id = barItems.find(
        (item) => item.key.toLowerCase() === event.key.toLowerCase(),
      )?.id;
      if (!id || hidden(id)) return;
      event.preventDefault();
      event.stopPropagation();
      activate(id);
    };
    window.addEventListener("keydown", shortcut, true);
    return () => window.removeEventListener("keydown", shortcut, true);
  }, [
    activate,
    active,
    cancelPick,
    close,
    details,
    exit,
    host,
    menu,
    mode,
    outcome,
    selected.length,
    settings.hidden,
    settings.shortcut,
    shot,
    toast,
    work,
  ]);

  // The page navigated without unloading (single-page apps, history). What
  // was selected or previewed belongs to the old view, so release it. The
  // toolbar itself stays; a script merely rewriting the URL is ignored.
  useEffect(() => {
    const navigation = (
      window as { navigation?: EventTarget & { currentEntry?: unknown } }
    ).navigation;
    if (!navigation) return;
    const changed = (event: Event) => {
      const kind = (event as Event & { navigationType?: string })
        .navigationType;
      if (kind === "push" || kind === "traverse") exit();
    };
    navigation.addEventListener("currententrychange", changed);
    return () => navigation.removeEventListener("currententrychange", changed);
  }, [exit]);

  // Clicks outside the open menu close it without being swallowed.
  useEffect(() => {
    if (!menu) return;
    const away = (event: PointerEvent) => {
      if (!event.composedPath().includes(host)) setMenu(null);
    };
    window.addEventListener("pointerdown", away, true);
    return () => window.removeEventListener("pointerdown", away, true);
  }, [host, menu]);

  const framed = active === "responsive";
  useEffect(() => {
    if (!mode || mode === "pixels") return;
    const targets: Window[] = framed
      ? frameEls.flatMap((element) =>
          element.contentWindow ? [element.contentWindow] : [],
        )
      : [window];
    if (!targets.length) return;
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
      if (framed)
        lastFrame.current = Math.max(
          0,
          frameEls.findIndex((item) => item.contentWindow === event.view),
        );
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (mode === "region") {
          if (startRegion.current)
            setRegionBox(region(startRegion.current, position));
        } else if (mode === "font") {
          setHover(element && hasText(element) ? element : undefined);
          setPointer(position);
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
      if (mode === "element") screenshotElement(element);
      else if (mode === "single") {
        if (event.shiftKey || selected.length)
          select((elements) =>
            elements.includes(element)
              ? elements.filter((item) => item !== element)
              : [...elements, element].slice(-32),
          );
        else makeCapture(false, [element]);
      } else if (mode === "font") {
        if (!hasText(element)) return;
        const current = session.current;
        void copyText(fontFacts(element).declarations).then(
          () => {
            if (session.current === current) report("Font styles copied.");
          },
          (error) => report(describe(error)),
        );
      } else if (mode === "measure") {
        select([element]);
        setHover(undefined);
      } else {
        select([element]);
        setMode(undefined);
        setHover(undefined);
        if (active === "color")
          copyColor(
            (element.ownerDocument.defaultView ?? window).getComputedStyle(
              element,
            ).color,
          );
      }
    };
    const reset = () => {
      startRegion.current = null;
      setRegionBox(undefined);
    };
    window.addEventListener("blur", reset);
    for (const target of targets) {
      target.addEventListener("pointercancel", reset, true);
      target.addEventListener("pointermove", move, true);
      target.addEventListener("pointerdown", down, true);
      target.addEventListener("pointerup", up, true);
      target.addEventListener("click", click, true);
    }
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("blur", reset);
      for (const target of targets) {
        target.removeEventListener("pointercancel", reset, true);
        target.removeEventListener("pointermove", move, true);
        target.removeEventListener("pointerdown", down, true);
        target.removeEventListener("pointerup", up, true);
        target.removeEventListener("click", click, true);
      }
    };
  }, [
    active,
    copyColor,
    frameEls,
    framed,
    host,
    makeCapture,
    makeScreenshot,
    mode,
    screenshotElement,
    selected.length,
  ]);

  const hiddenTools = settings.hidden;
  const items = barItems.map((item) => ({
    ...item,
    shown: !item.hides || !hiddenTools.includes(item.hides),
  }));
  const state: PillState | undefined = work
    ? { kind: "work", stage: work.stage, percent: work.percent }
    : outcome?.kind === "copied"
      ? {
          kind: "done",
          text: "Copied to Clipboard",
          spoken: "Copied to Figma. Ready to paste.",
          details: !!capture && active !== "screenshot",
        }
      : outcome?.kind === "done"
        ? { kind: "done", text: outcome.text, details: false }
        : outcome?.kind === "retry"
          ? { kind: "retry", text: outcome.text }
          : outcome?.kind === "error"
            ? { kind: "error", text: outcome.text }
            : mode === "single"
              ? { kind: "pick", count: selected.length }
              : mode === "region"
                ? { kind: "hint", text: "Drag to capture an area" }
                : mode === "element"
                  ? { kind: "hint", text: "Click an element to capture" }
                  : undefined;
  const responsiveBar = framed && !state;
  const onCancel = () => {
    if (work) {
      job.current?.abort(new DOMException("Capture cancelled.", "AbortError"));
      if (framed) cancelPick();
      else exit();
      return;
    }
    if (framed) cancelPick();
    else exit();
  };
  const pill =
    state || responsiveBar ? (
      state ? (
        <Pill
          state={state}
          onCapture={() => makeCapture(false, selected)}
          onCancel={onCancel}
          onRetry={retryCopy}
          onDetails={() => showDetails(true)}
        />
      ) : (
        <ResponsivePill
          dock={dock}
          device={device}
          menu={menu === "device"}
          busy={!frameEls.length}
          note={frames?.notes.join(" ")}
          onMenu={(openMenu) => setMenu(openMenu ? "device" : null)}
          onDevice={chooseDevice}
          onRotate={() =>
            chooseDevice({
              ...device,
              width: device.height,
              height: device.width,
            })
          }
          onPick={pickInFrame}
          onFrame={captureFrame}
          onCancel={exit}
        />
      )
    ) : undefined;

  const frameSizes =
    device.kind === "split"
      ? splitDevices
      : [
          {
            width: device.width,
            height: device.height,
            label: `${deviceLabel(device.kind)} ${device.width}×${device.height}`,
          },
        ];
  const theme = settings.theme === "light" ? "light" : "dark";
  const extra = isExtra(active) ? active : undefined;
  const barActive: BarId | null =
    active && !isExtra(active) && active !== "full" ? active : null;
  const popover =
    menu !== null ||
    active === "assets" ||
    !!extra ||
    (details && !!capture) ||
    !!shot;
  const inspecting = active === "inspect" || active === "typography";

  return (
    <div className="ss-app sb" data-theme={theme} data-phase={phase}>
      {framed && frames && (
        <ResponsiveFrame
          html={frames.html}
          frames={frameSizes.map((item) =>
            device.kind === "split"
              ? { width: item.width, height: item.height, label: item.label }
              : { width: item.width, height: item.height },
          )}
          onFrames={setFrameEls}
        />
      )}
      {mode === "region" && (
        <div
          ref={regionSurface}
          className="ss-region-surface"
          aria-hidden="true"
        />
      )}
      {active === "assets" && (
        <div className="sb-dim" aria-hidden="true" onClick={exit} />
      )}
      {mode === "measure" ? (
        <MeasureOverlay hover={hover} reference={selected[0]} />
      ) : (
        mode !== "font" && (
          <Highlights hover={hover} selected={selected} boxes={inspecting} />
        )
      )}
      {mode === "font" && hover && pointer && (
        <FontTip element={hover} point={pointer} />
      )}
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
      <Bar
        dock={dock}
        items={items}
        active={barActive}
        moreOpen={menu === "more"}
        busy={!!work}
        pill={pill}
        onTool={(id, event) => activate(id, event.shiftKey)}
        onToolMenu={(id) => {
          if (id === "screenshot") activate("screenshot", true);
        }}
        onMore={() => {
          const opening = menu !== "more";
          if (opening && isExtra(active)) exit();
          setMenu(opening ? "more" : null);
        }}
      >
        {toast && (
          <div
            className={popover ? "sb-toast sb-toast-top" : "sb-toast"}
            role="status"
          >
            <span>{toast}</span>
            <button
              className="sb-icon"
              aria-label="Dismiss notification"
              title="Dismiss notification"
              onClick={() => report("")}
            >
              <X size={13} />
            </button>
          </div>
        )}
        {menu === "more" && (
          <MoreMenu
            dock={dock}
            hidden={hiddenTools}
            hasCapture={!!capture}
            canChooseFolder={
              import.meta.env.FIREFOX &&
              location.protocol === "file:" &&
              settings.localAssets &&
              !work
            }
            onToggle={toggleTool}
            onChoose={choose}
          />
        )}
        {menu === "shot" && (
          <ScreenshotMenu
            dock={dock}
            output={settings.screenshotOutput}
            disabled={!!work}
            onChoose={shotChoice}
            onOutput={(screenshotOutput) => {
              void getSettings()
                .then((current) =>
                  setStoredSettings({ ...current, screenshotOutput }),
                )
                .catch((error) => report(describe(error)));
            }}
          />
        )}
        {active === "assets" && (
          <AssetGrabber dock={dock} onClose={exit} report={report} />
        )}
        {extra && (
          <ExtraPanel
            id={extra}
            dock={dock}
            selected={selected}
            hover={hover}
            sample={sample}
            format={settings.colorFormat}
            pick={() => {
              clearPick();
              setMode("pick");
            }}
            pickPixel={() => {
              clearPick();
              pickColor();
            }}
            report={report}
            onClose={exit}
            contextual={(element) => (
              <div className="ss-row">
                <button
                  onClick={(event) => {
                    if (event.nativeEvent.isTrusted)
                      makeCapture(false, [element]);
                  }}
                >
                  Copy to Figma
                </button>
                <button
                  onClick={(event) => {
                    if (event.nativeEvent.isTrusted) screenshotElement(element);
                  }}
                >
                  Screenshot element
                </button>
              </div>
            )}
          />
        )}
        {details && capture && (
          <Popover
            dock={dock}
            anchor="dock"
            width={320}
            label="Figma panel"
            title={capture.scene.title}
            subtitle={`${capture.scene.counts.layers} layers · ${capture.scene.frames.length} frame(s)`}
            onClose={() => showDetails(false)}
            className="sb-extra"
          >
            <div className="ss-content">
              <div className="ss-row">
                <button
                  className={
                    outcome?.kind === "retry" ? "ss-primary" : undefined
                  }
                  onClick={(event) => {
                    if (!event.nativeEvent.isTrusted) return;
                    void copyCapture(capture).then(
                      () => {
                        setOutcome({ kind: "copied" });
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
                        (blob) =>
                          saveBlob(
                            blob,
                            `${safeName(capture.scene.title)}.snowyshot`,
                          ),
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
          </Popover>
        )}
        {shot && (
          <ShotPreview
            dock={dock}
            shot={shot}
            onClose={() => setShot(undefined)}
            onSave={() => saveBlob(shot.blob, screenshotName(shot))}
            onCopy={() =>
              void copyImage(shot.png).then(
                () => report("Image copied."),
                (error) => report(describe(error)),
              )
            }
          />
        )}
      </Bar>
    </div>
  );
}
