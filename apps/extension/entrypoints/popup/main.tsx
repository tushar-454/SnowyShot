import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Camera, Layers3, ScanLine, Settings2 } from "lucide-react";
import { type Action, send } from "../../lib/messages";
import { describe } from "../../lib/actions";
import { db } from "../../lib/db";
import { getSettings, type Settings } from "../../lib/settings";
import "../../ui.css";

function Popup() {
  const [theme, setTheme] = useState<Settings["theme"]>("system");
  const [fileAccess, setFileAccess] = useState<boolean>();
  const [recent, setRecent] = useState<string[]>([]);
  const [message, report] = useState("");
  const [pending, setPending] = useState(false);
  useEffect(() => {
    void getSettings().then(
      (settings) => setTheme(settings.theme),
      (error) => report(describe(error)),
    );
    void chrome.extension
      .isAllowedFileSchemeAccess()
      .then(setFileAccess, (error) => report(describe(error)));
    void db.captures
      .orderBy("created")
      .reverse()
      .limit(3)
      .toArray()
      .then(
        (entries) => {
          setRecent(entries.map((entry) => entry.scene.title));
        },
        (error) => report(describe(error)),
      );
  }, []);
  const run = async (action: Action) => {
    setPending(true);
    report("");
    try {
      await send({ kind: "tab.action", action });
      window.close();
    } catch (error) {
      report(describe(error));
    } finally {
      setPending(false);
    }
  };
  return (
    <div className="ss-app ss-popup" data-theme={theme}>
      <header className="ss-intro">
        <img src="/icons/logo.svg" alt="" />
        <div>
          <h1>SnowyShot</h1>
          <p>The offline-first web toolkit for Figma.</p>
        </div>
      </header>
      <main>
        <button
          className="ss-primary"
          disabled={pending}
          onClick={() => void run("open")}
        >
          Open toolbar
        </button>
        <button disabled={pending} onClick={() => void run("capture")}>
          <Layers3 size={16} /> Capture full page
        </button>
        <button disabled={pending} onClick={() => void run("select")}>
          <ScanLine size={16} /> Capture selected elements
        </button>
        <button disabled={pending} onClick={() => void run("screenshot")}>
          <Camera size={16} /> Screenshot viewport
        </button>
        {message && (
          <p role="alert" className="ss-notice">
            {message}
          </p>
        )}
        <div className="ss-facts">
          <span>Processing</span>
          <strong>Local and offline</strong>
          <span>File URL access</span>
          <span>
            {fileAccess == null
              ? "Checking…"
              : fileAccess
                ? "Enabled"
                : "Disabled"}
          </span>
        </div>
        {fileAccess === false && (
          <p>
            In Chrome or Brave, open Extensions → SnowyShot → Details → Allow
            access to file URLs.
          </p>
        )}
        {!!recent.length && (
          <div>
            <strong>Recent captures</strong>
            <ul>
              {recent.map((name, i) => (
                <li key={i}>{name}</li>
              ))}
            </ul>
          </div>
        )}
      </main>
      <footer>
        <span>v{chrome.runtime.getManifest().version}</span>
        <button onClick={() => void chrome.runtime.openOptionsPage()}>
          <Settings2 size={15} /> Settings
        </button>
      </footer>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Popup />);
