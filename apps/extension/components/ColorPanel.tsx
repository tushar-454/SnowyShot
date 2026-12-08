import { useEffect, useState } from "react";
import { Pipette } from "lucide-react";
import { copyText, describe } from "../lib/actions";
import { colorValue } from "../lib/color";
import { contrast, designTokens, elementColors } from "../lib/inspect";
import { colorFormats, type Settings } from "../lib/settings";

export function ColorPanel({
  selected,
  checkContrast,
  sample,
  format,
  pick,
  pickPixel,
  report,
}: {
  selected?: Element;
  checkContrast: boolean;
  sample?: string;
  format: Settings["colorFormat"];
  pick: () => void;
  pickPixel: () => void;
  report: (message: string) => void;
}) {
  const [colors, setColors] = useState<string[]>();
  const [manual, setManual] = useState<{
    foreground: string;
    background: string;
  }>();
  const [palette, showPalette] = useState(false);
  const paint = selected?.isConnected ? elementColors(selected) : undefined;
  const foreground = manual?.foreground ?? paint?.foreground ?? "";
  const background = manual?.background ?? paint?.background ?? "";
  const ratio = contrast(foreground, background);
  const copy = (value: string) =>
    void copyText(value).then(
      () => report(`Copied ${value}.`),
      (error) => report(describe(error)),
    );
  useEffect(() => {
    if (checkContrast || !palette) return;
    const controller = new AbortController();
    void designTokens(document, controller.signal).then(
      (tokens) => setColors(tokens.colors),
      (error) => {
        if (!controller.signal.aborted) report(describe(error));
      },
    );
    return () => controller.abort();
  }, [checkContrast, palette, report]);
  if (!checkContrast) {
    return (
      <>
        <div className="ss-row">
          <button onClick={pick}>
            <Pipette size={15} /> Sample element
          </button>
          <button
            onClick={(event) => {
              if (event.nativeEvent.isTrusted) pickPixel();
            }}
          >
            Pick pixel
          </button>
        </div>
        {sample && (
          <div className="ss-action-list">
            {colorFormats.map((item) => (
              <button
                key={item}
                className={item === format ? "ss-primary" : undefined}
                onClick={(event) => {
                  if (event.nativeEvent.isTrusted)
                    copy(colorValue(sample, item));
                }}
              >
                <i className="ss-swatch" style={{ backgroundColor: sample }} />{" "}
                {colorValue(sample, item)}
              </button>
            ))}
          </div>
        )}
        <button aria-expanded={palette} onClick={() => showPalette(!palette)}>
          {palette ? "Hide page palette" : "Show page palette"}
        </button>
        {palette &&
          (colors ? (
            <div className="ss-palette" aria-label="Extracted palette">
              {colors.slice(0, 56).map((color) => (
                <button
                  key={color}
                  aria-label={`Copy ${color}`}
                  title={color}
                  style={{ backgroundColor: color }}
                  onClick={(event) => {
                    if (event.nativeEvent.isTrusted)
                      copy(colorValue(color, format));
                  }}
                />
              ))}
            </div>
          ) : (
            <p role="status">Extracting page colors…</p>
          ))}
      </>
    );
  }
  return (
    <>
      {selected && (
        <button
          onClick={() => {
            setManual(undefined);
            pick();
          }}
        >
          <Pipette size={15} /> Check another element
        </button>
      )}
      <label className="ss-field">
        Foreground
        <input
          value={foreground}
          onChange={(event) =>
            setManual({ foreground: event.target.value, background })
          }
        />
      </label>
      <label className="ss-field">
        Background
        <input
          value={background}
          onChange={(event) =>
            setManual({ foreground, background: event.target.value })
          }
        />
      </label>
      {ratio === null ? (
        <p>
          {paint && !paint.background
            ? "Background paint is complex. Enter the color behind the text."
            : "Select an element or enter valid CSS colors."}
        </p>
      ) : (
        <>
          <div
            className="ss-sample"
            style={{ color: foreground, backgroundColor: background }}
          >
            Contrast sample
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
          <button
            onClick={(event) => {
              if (event.nativeEvent.isTrusted)
                copy(`${foreground} / ${background} · ${ratio.toFixed(2)}:1`);
            }}
          >
            Copy colors and ratio
          </button>
        </>
      )}
    </>
  );
}
