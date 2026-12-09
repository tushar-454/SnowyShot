import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { readScreenshot } from "../../lib/db";
import { copyImage, describe, saveBlob } from "../../lib/actions";
import { pdfFromImage } from "../../lib/pdf";
import "./style.css";

type Loaded = { png: Blob; width: number; height: number };

function Screenshot() {
  const [shot, setShot] = useState<Loaded | null | undefined>();
  const [url, setUrl] = useState("");
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actual, setActual] = useState(false);
  const [toast, setToast] = useState<{ text: string; error?: boolean }>();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const say = (text: string, error = false) => {
    clearTimeout(timer.current);
    setToast({ text, error });
    timer.current = setTimeout(() => setToast(undefined), 3500);
  };

  useEffect(() => {
    const id = new URLSearchParams(location.search).get("id");
    if (!id || !/^[0-9a-f-]{36}$/i.test(id)) {
      setShot(null);
      return;
    }
    let live = true;
    readScreenshot(id).then(
      (entry) => {
        if (live) setShot(entry ?? null);
      },
      () => {
        if (live) setShot(null);
      },
    );
    return () => {
      live = false;
      clearTimeout(timer.current);
    };
  }, []);

  useEffect(() => {
    if (!shot) return;
    const objectUrl = URL.createObjectURL(shot.png);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [shot]);

  const name = shot ? `snowyshot-${shot.width}x${shot.height}` : "snowyshot";
  return (
    <div className="shot">
      <header>
        <h1>SnowyShot Screenshot</h1>
        {shot && (
          <span className="size">
            {shot.width} × {shot.height} px
          </span>
        )}
        {shot && (
          <div className="actions">
            <button
              className="primary"
              disabled={copied || busy}
              onClick={(event) => {
                if (!event.nativeEvent.isTrusted) return;
                void (async () => {
                  try {
                    await copyImage(shot.png);
                    setCopied(true);
                    say("Screenshot copied. Paste into Figma.");
                  } catch (error) {
                    say(`Could not copy the image. ${describe(error)}`, true);
                  }
                })();
              }}
            >
              {copied ? "Copied to Figma" : "Copy to Figma"}
            </button>
            <button
              onClick={(event) => {
                if (event.nativeEvent.isTrusted)
                  saveBlob(shot.png, `${name}.png`);
              }}
            >
              Download PNG
            </button>
            <button
              disabled={busy}
              onClick={(event) => {
                if (!event.nativeEvent.isTrusted) return;
                setBusy(true);
                pdfFromImage(shot.png)
                  .then(
                    (pdf) => saveBlob(pdf, `${name}.pdf`),
                    (error) => say(describe(error), true),
                  )
                  .finally(() => setBusy(false));
              }}
            >
              Download PDF
            </button>
          </div>
        )}
      </header>
      <main>
        {shot === undefined && <p className="empty">Loading screenshot…</p>}
        {shot === null && (
          <p className="empty" role="alert">
            This screenshot is no longer available. Take it again from the page
            with SnowyShot.
          </p>
        )}
        {shot && url && (
          <img
            src={url}
            className={actual ? "actual" : undefined}
            alt={`Screenshot, ${shot.width} by ${shot.height} pixels`}
            onClick={() => setActual(!actual)}
          />
        )}
      </main>
      {toast && (
        <div className={toast.error ? "toast error" : "toast"} role="status">
          {toast.text}
        </div>
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Screenshot />);
