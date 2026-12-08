import { ClipboardPaste, FileCode2, Trash2, Upload } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { analyzeHtmlCode } from "../../inputs/html-code";
import { Advanced } from "../components/Advanced";
import { ViewportPicker } from "../components/Viewport";
import { useController } from "../context";
import { Button, Notice } from "../primitives";
import { useStore, type Tab } from "../store";

const tabs: { id: Tab; label: string }[] = [
  { id: "upload", label: "Upload" },
  { id: "code", label: "HTML code" },
];

function Dropzone() {
  const controller = useController();
  const autoImport = useStore((s) => s.prefs.autoImport);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const depth = useRef(0);

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    depth.current = 0;
    setOver(false);
    void controller.handleFiles(Array.from(event.dataTransfer.files));
  };
  return (
    <div>
      <button
        type="button"
        aria-describedby="dz-help"
        onClick={() => input.current?.click()}
        onDragEnter={(e) => {
          e.preventDefault();
          depth.current++;
          setOver(true);
        }}
        onDragOver={(e) => e.preventDefault()}
        onDragLeave={() => {
          if (--depth.current <= 0) {
            depth.current = 0;
            setOver(false);
          }
        }}
        onDrop={onDrop}
        data-over={over}
        className={`group flex h-[168px] w-full flex-col items-center justify-center gap-1 rounded-xl border border-dashed px-4 text-center transition-colors ${
          over
            ? "border-[var(--sn-accent-line)] bg-[var(--sn-accent-soft)]"
            : "border-[var(--sn-border-strong)] bg-[var(--sn-bg-2)] hover:border-[var(--sn-accent-line)] hover:bg-[var(--sn-accent-soft)]"
        }`}
      >
        <span
          className={`mb-1 grid h-9 w-9 place-items-center rounded-full border transition-colors ${
            over
              ? "border-[var(--sn-accent-line)] text-[var(--sn-accent-line)]"
              : "border-[var(--sn-border-strong)] text-[var(--sn-text-2)] group-hover:text-[var(--sn-accent-line)]"
          }`}
        >
          <Upload size={16} strokeWidth={1.75} aria-hidden="true" />
        </span>
        <span className="text-[13px] font-medium">
          {over ? "Release to import" : "Drop your HTML file"}
        </span>
        <span className="text-[12px] text-[var(--sn-text-2)]">
          or click to browse files
        </span>
        <span className="mt-1 text-[10px] tracking-wide text-[var(--sn-text-3)]">
          HTML · ZIP · SNOWYSHOT
        </span>
      </button>
      <input
        ref={input}
        type="file"
        hidden
        accept=".html,.htm,.zip,.snowyshot,text/html,application/zip"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          void controller.handleFiles(files);
        }}
      />
      <p
        id="dz-help"
        className="mt-2 text-center text-[11px] text-[var(--sn-text-3)]"
      >
        {autoImport
          ? "Your file is converted and added to the canvas automatically."
          : "You’ll see a preview before anything is added."}
      </p>
    </div>
  );
}

function CodeInput() {
  const controller = useController();
  const code = useStore((s) => s.code);
  const set = useStore((s) => s.set);
  const [note, setNote] = useState<string>();
  const autoImport = useStore((s) => s.prefs.autoImport);
  const analysis = useMemo(
    () => (code ? analyzeHtmlCode(code) : undefined),
    [code],
  );
  const area = useRef<HTMLTextAreaElement>(null);

  const paste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      set({ code: text });
      setNote(undefined);
    } catch {
      setNote(
        "Clipboard access isn’t available here. Click the editor and press Ctrl/⌘+V.",
      );
      area.current?.focus();
    }
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <label
          htmlFor="html-code"
          className="text-[11px] font-medium text-[var(--sn-text-2)]"
        >
          HTML and CSS
        </label>
        <div className="flex gap-1">
          <Button
            variant="ghost"
            className="h-6 px-2 text-[11px]"
            onClick={() => void paste()}
          >
            <ClipboardPaste size={12} aria-hidden="true" /> Paste
          </Button>
          <Button
            variant="ghost"
            className="h-6 px-2 text-[11px]"
            disabled={!code}
            onClick={() => {
              set({ code: "" });
              area.current?.focus();
            }}
          >
            <Trash2 size={12} aria-hidden="true" /> Clear
          </Button>
        </div>
      </div>
      <textarea
        id="html-code"
        ref={area}
        value={code}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        wrap="off"
        placeholder={
          "<!doctype html>\n<html>\n  <style>…</style>\n  <body>…</body>\n</html>"
        }
        onChange={(e) => set({ code: e.target.value })}
        aria-invalid={analysis ? !analysis.ok : undefined}
        aria-describedby="code-feedback"
        className="sn-scroll h-[148px] w-full resize-none rounded-lg border border-[var(--sn-border-strong)] bg-[var(--sn-bg-2)] p-2.5 font-mono text-[11px] leading-4 placeholder:text-[var(--sn-text-3)] focus-visible:bg-[var(--sn-bg)]"
      />
      <div
        id="code-feedback"
        className="min-h-4 text-[11px] leading-4 text-[var(--sn-text-3)]"
        aria-live="polite"
      >
        {note && <span>{note}</span>}
        {!note && analysis && analysis.errors.length > 0 && (
          <span className="text-[var(--sn-danger)]">{analysis.errors[0]}</span>
        )}
        {!note && analysis?.ok && (
          <span>
            {analysis.elements} elements
            {analysis.notes.length > 0 && ` · ${analysis.notes[0]}`}
          </span>
        )}
      </div>
      <Button
        variant="primary"
        full
        disabled={!analysis?.ok}
        onClick={() => void controller.handleCode(code)}
      >
        <FileCode2 size={14} aria-hidden="true" />
        {autoImport ? "Import to Figma" : "Preview"}
      </Button>
    </div>
  );
}

export function Home() {
  const tab = useStore((s) => s.tab);
  const set = useStore((s) => s.set);
  const inputError = useStore((s) => s.inputError);
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});

  useEffect(() => {
    // Keep stray drops from navigating the plugin frame away.
    const stop = (e: Event) => e.preventDefault();
    window.addEventListener("dragover", stop);
    window.addEventListener("drop", stop);
    return () => {
      window.removeEventListener("dragover", stop);
      window.removeEventListener("drop", stop);
    };
  }, []);

  const onKey = (event: React.KeyboardEvent, index: number) => {
    const next =
      event.key === "ArrowRight"
        ? index + 1
        : event.key === "ArrowLeft"
          ? index - 1
          : undefined;
    if (next === undefined) return;
    const target = tabs[(next + tabs.length) % tabs.length];
    if (!target) return;
    set({ tab: target.id });
    refs.current[target.id]?.focus();
  };

  return (
    <div className="flex flex-col gap-4">
      <div
        role="tablist"
        aria-label="Import source"
        className="-mb-1 flex gap-4 border-b border-[var(--sn-border)]"
      >
        {tabs.map((t, i) => (
          <button
            key={t.id}
            ref={(el) => {
              refs.current[t.id] = el;
            }}
            id={`tab-${t.id}`}
            role="tab"
            type="button"
            aria-selected={tab === t.id}
            aria-controls={`panel-${t.id}`}
            tabIndex={tab === t.id ? 0 : -1}
            onClick={() => set({ tab: t.id })}
            onKeyDown={(e) => onKey(e, i)}
            className={`-mb-px h-8 border-b-2 text-[12px] ${
              tab === t.id
                ? "border-[var(--sn-accent-line)] font-medium text-[var(--sn-text)]"
                : "border-transparent text-[var(--sn-text-2)] hover:text-[var(--sn-text)]"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div
        role="tabpanel"
        id={`panel-${tab}`}
        aria-labelledby={`tab-${tab}`}
        className="flex flex-col gap-3"
      >
        {tab === "upload" ? <Dropzone /> : <CodeInput />}
        {inputError && (
          <Notice tone="danger">
            <p className="font-medium">{inputError.message}</p>
            {inputError.hint && <p className="opacity-90">{inputError.hint}</p>}
          </Notice>
        )}
      </div>
      <ViewportPicker />
      <Advanced />
    </div>
  );
}
