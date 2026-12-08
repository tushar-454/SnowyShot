import { FileCode2 } from "lucide-react";
import { useController } from "../context";
import { Button } from "../primitives";
import { useStore } from "../store";

/** ZIP with several HTML files: the user chooses which pages to import. */
export function Pages() {
  const controller = useController();
  const pending = useStore((s) => s.pending);
  const autoImport = useStore((s) => s.prefs.autoImport);
  const pages = pending?.pages ?? [];
  const count = pages.filter((p) => p.selected).length;
  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div>
        <h2 className="text-[13px] font-semibold">Choose pages to import</h2>
        <p
          className="mt-0.5 break-words text-[11px] text-[var(--sn-text-2)]"
          title={pending?.name}
        >
          {pending?.name} contains {pages.length} HTML pages. Each selected page
          becomes its own frame.
        </p>
      </div>
      <fieldset className="sn-scroll min-h-0 flex-1 overflow-y-auto rounded-lg border border-[var(--sn-border)] p-1">
        <legend className="sr-only">Pages</legend>
        <ul>
          {pages.map((page) => (
            <li key={page.path}>
              <label className="flex min-h-8 cursor-pointer items-center gap-2 rounded-md px-2 py-1 hover:bg-[var(--sn-hover)]">
                <input
                  type="checkbox"
                  checked={page.selected}
                  onChange={(e) =>
                    controller.setPageSelected(page.path, e.target.checked)
                  }
                  className="h-3.5 w-3.5 accent-[var(--sn-accent-line)]"
                />
                <FileCode2
                  size={13}
                  className="shrink-0 text-[var(--sn-text-3)]"
                  aria-hidden="true"
                />
                <span
                  className="min-w-0 flex-1 truncate text-[12px]"
                  title={page.path}
                >
                  {page.path}
                </span>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>
      <div className="flex gap-2">
        <Button variant="secondary" onClick={() => controller.clearPending()}>
          Back
        </Button>
        <Button
          variant="primary"
          className="flex-1"
          disabled={!count}
          onClick={() => void controller.confirmPending()}
        >
          {autoImport
            ? `Import ${count} page${count === 1 ? "" : "s"}`
            : "Preview"}
        </Button>
      </div>
    </div>
  );
}
