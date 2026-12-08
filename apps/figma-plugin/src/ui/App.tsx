import { Lock, SlidersHorizontal } from "lucide-react";
import { useEffect } from "react";
import { Logo } from "./primitives";
import { Done } from "./screens/Done";
import { Failed } from "./screens/Failed";
import { Home } from "./screens/Home";
import { Pages } from "./screens/Pages";
import { Processing } from "./screens/Processing";
import { Review } from "./screens/Review";
import { activePhases, useStore } from "./store";

export function App() {
  const phase = useStore((s) => s.phase);
  const pending = useStore((s) => s.pending);
  const theme = useStore((s) => s.theme);
  const advancedOpen = useStore((s) => s.advancedOpen);
  const set = useStore((s) => s.set);

  useEffect(() => {
    // Figma sets .figma-light/.figma-dark; outside Figma we mirror the theme.
    const html = document.documentElement;
    if (
      !html.classList.contains("figma-light") &&
      !html.classList.contains("figma-dark")
    )
      html.dataset.theme = theme;
  }, [theme]);

  let body;
  if (activePhases.includes(phase)) body = <Processing />;
  else if (phase === "completed") body = <Done />;
  else if (phase === "failed" || phase === "cancelled") body = <Failed />;
  else if (pending?.previewDoc) body = <Review />;
  else if (pending?.pages) body = <Pages />;
  else body = <Home />;

  const home = body.type === Home;
  return (
    <div className="flex h-full min-w-[340px] flex-col">
      <header className="flex h-12 shrink-0 items-center justify-between px-4">
        <div className="flex items-center gap-2.5">
          <Logo size={22} />
          <div className="leading-tight">
            <h1 className="text-[13px] font-semibold">SnowyShot</h1>
            <p className="text-[11px] text-[var(--sn-text-3)]">
              Import the web. Edit everything.
            </p>
          </div>
        </div>
        {home && (
          <button
            type="button"
            aria-label="Advanced settings"
            aria-pressed={advancedOpen}
            onClick={() => set({ advancedOpen: !advancedOpen })}
            className={`grid h-7 w-7 place-items-center rounded-md text-[var(--sn-text-2)] hover:bg-[var(--sn-hover)] hover:text-[var(--sn-text)] ${advancedOpen ? "bg-[var(--sn-hover)]" : ""}`}
          >
            <SlidersHorizontal size={14} aria-hidden="true" />
          </button>
        )}
      </header>
      <main className="sn-scroll min-h-0 flex-1 overflow-y-auto px-4 pt-2 pb-3">
        {body}
      </main>
      <footer className="flex h-8 shrink-0 items-center justify-center gap-1.5 border-t border-[var(--sn-border)] text-[11px] text-[var(--sn-text-3)]">
        <Lock size={11} aria-hidden="true" />
        Local processing · No uploads
      </footer>
    </div>
  );
}
