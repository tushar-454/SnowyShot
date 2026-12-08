import { ChevronRight, Plus, X } from "lucide-react";
import { useId, useState } from "react";
import { viewportPresets } from "../../shared/preferences";
import { useController } from "../context";
import { Switch } from "../primitives";
import { useStore } from "../store";

const extra = ["desktop", "laptop", "tablet", "mobile"] as const;

function FontMapping() {
  const prefs = useStore((s) => s.prefs);
  const patch = useStore((s) => s.patchPrefs);
  const fonts = useStore((s) => s.fonts);
  const controller = useController();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const listId = useId();
  const entries = Object.entries(prefs.fontMap);

  const commit = (map: Record<string, string>) => {
    patch({ fontMap: map });
    controller.savePrefs();
  };
  return (
    <div className="mt-1 border-t border-[var(--sn-border)] pt-3">
      <p className="mb-0.5 text-[12px] font-medium">Font mapping</p>
      <p className="mb-2 text-[11px] leading-4 text-[var(--sn-text-3)]">
        Web fonts that Figma doesn’t have are replaced. Choose the font to use
        instead.
      </p>
      {entries.length > 0 && (
        <ul className="mb-2 space-y-1">
          {entries.map(([family, target]) => (
            <li key={family} className="flex items-center gap-1.5 text-[11px]">
              <span className="min-w-0 flex-1 truncate" title={family}>
                {family}
              </span>
              <span className="text-[var(--sn-text-3)]" aria-hidden="true">
                →
              </span>
              <span className="min-w-0 flex-1 truncate" title={target}>
                {target}
              </span>
              <button
                type="button"
                aria-label={`Remove mapping for ${family}`}
                className="rounded p-1 text-[var(--sn-text-3)] hover:bg-[var(--sn-hover)]"
                onClick={() => {
                  const next = { ...prefs.fontMap };
                  delete next[family];
                  commit(next);
                }}
              >
                <X size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="flex items-center gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          const key = from.trim().toLowerCase();
          if (!key || !to.trim()) return;
          commit({ ...prefs.fontMap, [key]: to.trim() });
          setFrom("");
          setTo("");
        }}
      >
        <input
          aria-label="Font used in the page"
          placeholder="Page font"
          value={from}
          onChange={(e) => setFrom(e.target.value)}
          className="h-7 min-w-0 flex-1 rounded-md border border-[var(--sn-border-strong)] bg-[var(--sn-bg)] px-2 text-[11px]"
        />
        <input
          aria-label="Figma font to use instead"
          placeholder="Figma font"
          list={listId}
          value={to}
          onFocus={() => fonts.length === 0 && controller.requestFonts()}
          onChange={(e) => setTo(e.target.value)}
          className="h-7 min-w-0 flex-1 rounded-md border border-[var(--sn-border-strong)] bg-[var(--sn-bg)] px-2 text-[11px]"
        />
        <datalist id={listId}>
          {fonts.slice(0, 600).map((f) => (
            <option key={f.family} value={f.family} />
          ))}
        </datalist>
        <button
          type="submit"
          aria-label="Add font mapping"
          disabled={!from.trim() || !to.trim()}
          className="grid h-7 w-7 shrink-0 place-items-center rounded-md border border-[var(--sn-border-strong)] hover:bg-[var(--sn-hover)] disabled:opacity-40"
        >
          <Plus size={13} />
        </button>
      </form>
    </div>
  );
}

export function Advanced() {
  const open = useStore((s) => s.advancedOpen);
  const set = useStore((s) => s.set);
  const prefs = useStore((s) => s.prefs);
  const patch = useStore((s) => s.patchPrefs);
  const controller = useController();
  const panel = useId();

  const toggle =
    <K extends keyof typeof prefs>(key: K) =>
    (value: (typeof prefs)[K]) => {
      patch({ [key]: value } as Partial<typeof prefs>);
      controller.savePrefs();
    };
  const toggleExtra = (id: (typeof extra)[number]) => {
    const has = prefs.extraViewports.includes(id);
    patch({
      extraViewports: has
        ? prefs.extraViewports.filter((v) => v !== id)
        : [...prefs.extraViewports, id],
    });
    controller.savePrefs();
  };

  return (
    <section aria-label="Advanced settings">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panel}
        onClick={() => set({ advancedOpen: !open })}
        className="flex h-8 w-full items-center justify-between rounded-md px-1 text-[12px] text-[var(--sn-text-2)] hover:text-[var(--sn-text)]"
      >
        <span>Advanced settings</span>
        <ChevronRight
          size={14}
          className={`transition-transform ${open ? "rotate-90" : ""}`}
          aria-hidden="true"
        />
      </button>
      {open && (
        <div
          id={panel}
          className="sn-enter mt-1 rounded-lg border border-[var(--sn-border)] px-3 py-2"
        >
          <Switch
            label="Import automatically"
            hint="Off: preview the page before importing."
            checked={prefs.autoImport}
            onChange={toggle("autoImport")}
          />
          <Switch
            label="Auto layout"
            hint="Use Figma auto layout where it matches the browser."
            checked={prefs.autoLayout}
            onChange={toggle("autoLayout")}
          />
          <Switch
            label="Dark color scheme"
            hint="Render prefers-color-scheme: dark styles."
            checked={prefs.colorScheme === "dark"}
            onChange={(v) => {
              patch({ colorScheme: v ? "dark" : "light" });
              controller.savePrefs();
            }}
          />
          <Switch
            label="Match scripts to fonts"
            hint="Use Noto Sans Bengali for Bangla text when the page font lacks it."
            checked={prefs.scriptFallback}
            onChange={toggle("scriptFallback")}
          />
          <fieldset className="my-1 border-0 p-0">
            <legend className="mb-1 text-[12px]">Also import at</legend>
            <div className="flex flex-wrap gap-1.5">
              {extra
                .filter((id) => id !== (prefs.viewport as string))
                .map((id) => {
                  const on = prefs.extraViewports.includes(id);
                  return (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={on}
                      onClick={() => toggleExtra(id)}
                      className={`h-6 rounded-full border px-2.5 text-[11px] ${
                        on
                          ? "border-[var(--sn-accent-line)] bg-[var(--sn-accent-soft)] text-[var(--sn-text)]"
                          : "border-[var(--sn-border-strong)] text-[var(--sn-text-2)] hover:bg-[var(--sn-hover)]"
                      }`}
                    >
                      {viewportPresets[id].label} {viewportPresets[id].width}
                    </button>
                  );
                })}
            </div>
          </fieldset>
          <div className="mt-2 border-t border-[var(--sn-border)] pt-1">
            <Switch
              label="Color styles"
              hint="Reuse repeated colors as Figma styles."
              checked={prefs.colorStyles}
              onChange={toggle("colorStyles")}
            />
            <Switch
              label="Text styles"
              hint="Reuse repeated type settings as styles."
              checked={prefs.textStyles}
              onChange={toggle("textStyles")}
            />
            <Switch
              label="Variables"
              hint="Colors, spacing and radii in a new collection."
              checked={prefs.variables}
              onChange={toggle("variables")}
            />
            <Switch
              label="Components"
              hint="Turn identical repeated structures into components."
              checked={prefs.components}
              onChange={toggle("components")}
            />
            <Switch
              label="Close after import"
              checked={prefs.closeAfterImport}
              onChange={toggle("closeAfterImport")}
            />
          </div>
          <FontMapping />
        </div>
      )}
    </section>
  );
}
