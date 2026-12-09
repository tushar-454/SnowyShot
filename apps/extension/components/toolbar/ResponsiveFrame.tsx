import { useEffect, useRef, useState } from "react";

type Size = { width: number; height: number; label?: string };
const gap = 28;

/**
 * Dark backdrop with the page shown in rounded device frames. Each frame is a
 * script-free, sandboxed copy of the page, so media queries respond to the
 * frame width and nothing is loaded or navigated again.
 */
export function ResponsiveFrame({
  html,
  frames,
  onFrames,
}: {
  html: string;
  frames: Size[];
  onFrames: (frames: HTMLIFrameElement[]) => void;
}) {
  const refs = useRef<(HTMLIFrameElement | null)[]>([]);
  const loaded = useRef(new Set<number>());
  const [box, setBox] = useState({ width: innerWidth, height: innerHeight });
  useEffect(() => {
    const update = () => setBox({ width: innerWidth, height: innerHeight });
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  useEffect(() => {
    loaded.current.clear();
  }, [html, frames.length]);

  const total =
    frames.reduce((sum, frame) => sum + frame.width, 0) +
    gap * (frames.length - 1);
  const tallest = Math.max(...frames.map((frame) => frame.height));
  const scale = Math.min(
    1,
    (box.width - 48) / total,
    (box.height - (frames.length > 1 ? 150 : 128)) / tallest,
  );
  return (
    <div className="sb-backdrop">
      <div className="sb-frames" style={{ gap }}>
        {frames.map((frame, index) => (
          <figure key={`${frames.length}-${index}`}>
            {frame.label && <figcaption>{frame.label}</figcaption>}
            <div
              className="sb-device"
              style={{
                width: frame.width * scale,
                height: frame.height * scale,
              }}
            >
              <iframe
                ref={(element) => {
                  refs.current[index] = element;
                }}
                title={frame.label ?? "Page in device frame"}
                sandbox="allow-same-origin"
                srcDoc={html}
                style={{
                  width: frame.width,
                  height: frame.height,
                  transform: `scale(${scale})`,
                }}
                onLoad={(event) => {
                  const doc = event.currentTarget.contentDocument;
                  if (!doc) return;
                  // The copy must not navigate: block links and forms.
                  doc.addEventListener(
                    "click",
                    (e) => e.preventDefault(),
                    true,
                  );
                  doc.addEventListener(
                    "submit",
                    (e) => e.preventDefault(),
                    true,
                  );
                  loaded.current.add(index);
                  if (loaded.current.size === frames.length)
                    onFrames(
                      refs.current.filter(
                        (item): item is HTMLIFrameElement => !!item,
                      ),
                    );
                }}
              />
            </div>
          </figure>
        ))}
      </div>
    </div>
  );
}
