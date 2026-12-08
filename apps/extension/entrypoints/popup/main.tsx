import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Camera,
  Layers3,
  MousePointer2,
  PanelRight,
  Pipette,
  ScanLine,
  Settings2,
} from "lucide-react";
import { type Action, send } from "../../lib/messages";
import { describe } from "../../lib/actions";
import { getSettings, type Settings } from "../../lib/settings";
import "../../ui.css";

const actions = [
  { action: "capture", label: "Capture full page to Figma", icon: Layers3 },
  { action: "select", label: "Capture element to Figma", icon: ScanLine },
  { action: "screenshot-full", label: "Full-page screenshot", icon: Camera },
  { action: "inspect", label: "Inspect webpage", icon: MousePointer2 },
  { action: "color", label: "Sample element color", icon: Pipette },
] as const;

function Popup() {
  const [theme, setTheme] = useState<Settings["theme"]>("system");
  const [message, report] = useState("");
  const [shortcut, setShortcut] = useState("");
  const [pending, setPending] = useState(false);
  const running = useRef(false);
  useEffect(() => {
    void getSettings().then(
      (settings) => setTheme(settings.theme),
      (error) => report(describe(error)),
    );
    void chrome.commands.getAll().then(
      (commands) =>
        setShortcut(
          commands.find(({ name }) => name === "open-toolbar")?.shortcut ?? "",
        ),
      () => {},
    );
  }, []);
  const run = async (action: Action) => {
    if (running.current) return;
    running.current = true;
    setPending(true);
    report("");
    try {
      await send({ kind: "tab.action", action });
      window.close();
    } catch (error) {
      report(describe(error));
    } finally {
      running.current = false;
      setPending(false);
    }
  };
  return (
    <div className="ss-app ss-popup" data-theme={theme}>
      <header className="ss-intro">
        <img src="/icons/logo.svg" alt="" />
        <h1>SnowyShot</h1>
        <button
          aria-label="Settings"
          title="Settings"
          onClick={() => {
            void chrome.runtime
              .openOptionsPage()
              .catch((error) => report(describe(error)));
          }}
        >
          <Settings2 size={17} />
        </button>
      </header>
      <main aria-busy={pending}>
        <button
          className="ss-primary"
          disabled={pending}
          onClick={() => void run("toggle")}
        >
          <PanelRight size={16} /> Toggle toolbar
          {shortcut && <kbd>{shortcut}</kbd>}
        </button>
        {actions.map(({ action, label, icon: Icon }) => (
          <button
            key={action}
            disabled={pending}
            onClick={() => void run(action)}
          >
            <Icon size={16} /> {label}
          </button>
        ))}
        {message && (
          <p role="alert" className="ss-notice">
            {message}
          </p>
        )}
      </main>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Popup />);
