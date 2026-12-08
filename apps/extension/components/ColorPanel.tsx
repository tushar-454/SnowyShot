import { useEffect, useState } from "react";
import { converter, formatHex } from "culori";
import { Pipette } from "lucide-react";
import { copyText, describe } from "../lib/actions";
import { contrast, designTokens, elementColors } from "../lib/inspect";

type DropperWindow = Window & {
  EyeDropper?: new () => {
    open(options?: { signal?: AbortSignal }): Promise<{ sRGBHex: string }>;
  };
};
const toRgb = converter("rgb");

export function ColorPanel({
  selected,
  checkContrast,
  pick,
  report,
}: {
  selected?: Element;
  checkContrast: boolean;
  pick: () => void;
  report: (message: string) => void;
}) {
  const [colors, setColors] = useState<string[]>([]);
  const [foreground, setForeground] = useState("#122c42");
  const [background, setBackground] = useState("#f4f8fc");
  const elementPaint = selected ? elementColors(selected) : undefined;
  const shownForeground =
    elementPaint && !checkContrast
      ? (formatHex(toRgb(elementPaint.foreground)) ?? foreground)
      : foreground;
  const ratio = contrast(foreground, background);
  useEffect(() => {
    if (checkContrast) return;
    const controller = new AbortController();
    void designTokens(document, controller.signal).then(
      (tokens) => setColors(tokens.colors),
      (error) => {
        if (!controller.signal.aborted) report(describe(error));
      },
    );
    return () => controller.abort();
  }, [checkContrast, report]);
  return (
    <>
      <div className="ss-row">
        <button className="ss-primary" onClick={pick}>
          <Pipette size={15} /> Sample element
        </button>
        {!checkContrast && (
          <button
            onClick={(event) => {
              if (!event.nativeEvent.isTrusted) return;
              const Constructor = (window as DropperWindow).EyeDropper;
              if (!Constructor) {
                pick();
                return;
              }
              void new Constructor()
                .open()
                .then((value) => {
                  setForeground(value.sRGBHex);
                  return copyText(value.sRGBHex);
                })
                .then(
                  () => report("Pixel color copied."),
                  (error) => {
                    if ((error as Error).name !== "AbortError")
                      report(describe(error));
                  },
                );
            }}
          >
            Pick pixel
          </button>
        )}
        {checkContrast && elementPaint && (
          <button
            onClick={() => {
              setForeground(
                formatHex(toRgb(elementPaint.foreground)) || foreground,
              );
              setBackground(
                formatHex(toRgb(elementPaint.background)) || background,
              );
            }}
          >
            Use selection
          </button>
        )}
      </div>
      {checkContrast ? (
        <>
          <label className="ss-field">
            Foreground
            <input
              value={foreground}
              onChange={(event) => setForeground(event.target.value)}
            />
          </label>
          <label className="ss-field">
            Background
            <input
              value={background}
              onChange={(event) => setBackground(event.target.value)}
            />
          </label>
          {ratio === null ? (
            <p>Enter valid CSS colors.</p>
          ) : (
            <>
              <div
                className="ss-sample"
                style={{ color: foreground, backgroundColor: background }}
              >
                Readable at every size
              </div>
              <div className="ss-facts">
                <strong>Contrast</strong>
                <strong>{ratio.toFixed(2)}:1</strong>
                <span>WCAG AA normal text</span>
                <span>{ratio >= 4.5 ? "Pass" : "Fail"}</span>
                <span>WCAG AA large text</span>
                <span>{ratio >= 3 ? "Pass" : "Fail"}</span>
                <span>WCAG AAA normal text</span>
                <span>{ratio >= 7 ? "Pass" : "Fail"}</span>
              </div>
            </>
          )}
        </>
      ) : (
        <>
          <button
            onClick={(event) => {
              if (event.nativeEvent.isTrusted)
                void copyText(shownForeground).then(
                  () => report("Color copied."),
                  (error) => report(describe(error)),
                );
            }}
          >
            <i
              className="ss-swatch"
              style={{ backgroundColor: shownForeground }}
            />
            {shownForeground}
          </button>
          <div className="ss-palette" aria-label="Extracted palette">
            {colors.slice(0, 56).map((color) => (
              <button
                key={color}
                aria-label={`Copy ${color}`}
                title={color}
                style={{ backgroundColor: color }}
                onClick={(event) => {
                  if (event.nativeEvent.isTrusted)
                    void copyText(color).then(
                      () => report(`${color} copied.`),
                      (error) => report(describe(error)),
                    );
                }}
              />
            ))}
          </div>
        </>
      )}
    </>
  );
}
