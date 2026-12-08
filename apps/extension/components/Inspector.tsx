import { useEffect, useState } from "react";
import { Clipboard, ScanLine } from "lucide-react";
import {
  computedCss,
  designTokens,
  inspectBox,
  spacing,
  typography,
} from "../lib/inspect";
import { copyText, describe, saveBlob } from "../lib/actions";
import type { Tool } from "../lib/settings";

const px = (value: number) => Math.round(value * 10) / 10;
const identify = (element: Element) =>
  `${element.localName}${element.id ? `#${element.id}` : ""}`;

export function Highlights({
  hover,
  selected,
  tool,
}: {
  hover?: Element;
  selected: Element[];
  tool: Tool;
}) {
  const [, redraw] = useState(0);
  useEffect(() => {
    let frame: number;
    const resize = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => redraw((value) => value + 1));
    };
    const observer = new ResizeObserver(resize);
    for (const element of [...selected, ...(hover ? [hover] : [])])
      observer.observe(element);
    window.addEventListener("scroll", resize, true);
    window.addEventListener("resize", resize);
    return () => {
      window.removeEventListener("scroll", resize, true);
      window.removeEventListener("resize", resize);
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [hover, selected]);
  const elements = [
    ...selected.filter((el) => el.isConnected),
    ...(hover?.isConnected && !selected.includes(hover) ? [hover] : []),
  ];
  const first = elements[0]?.getBoundingClientRect();
  const second = elements[1]?.getBoundingClientRect();
  const metrics =
    first && second && tool === "Measure" ? spacing(first, second) : undefined;
  return (
    <div className="ss-overlays" aria-hidden="true">
      {elements.map((el, index) => {
        const rect = el.getBoundingClientRect();
        const box = inspectBox(el);
        const [mt, mr, mb, ml] = box.margins.map((value) =>
          Math.max(0, value),
        ) as [number, number, number, number];
        const [pt, pr, pb, pl] = box.padding;
        return (
          <div
            key={index}
            className="ss-highlight"
            style={{
              left: rect.x,
              top: rect.y,
              width: rect.width,
              height: rect.height,
            }}
          >
            {(tool === "Inspect" || tool === "Measure") && (
              <>
                <div
                  className="ss-margin"
                  style={{
                    inset: `-${mt}px -${mr}px -${mb}px -${ml}px`,
                    borderWidth: `${mt}px ${mr}px ${mb}px ${ml}px`,
                  }}
                />
                <div
                  className="ss-padding"
                  style={{ borderWidth: `${pt}px ${pr}px ${pb}px ${pl}px` }}
                />
              </>
            )}
            <span className={rect.y < 27 ? "ss-size ss-size-below" : "ss-size"}>
              {identify(el)} · {px(rect.width)} × {px(rect.height)}
            </span>
          </div>
        );
      })}
      {metrics && first && second && (
        <>
          {metrics.horizontal > 0 && (
            <div
              className="ss-distance ss-horizontal"
              style={{
                left: Math.min(first.right, second.right),
                top: Math.max(10, Math.max(first.top, second.top) + 8),
                width: metrics.horizontal,
              }}
            >
              <span>{px(metrics.horizontal)} px</span>
            </div>
          )}
          {metrics.vertical > 0 && (
            <div
              className="ss-distance ss-vertical"
              style={{
                left: Math.max(8, Math.max(first.left, second.left) + 8),
                top: Math.min(first.bottom, second.bottom),
                height: metrics.vertical,
              }}
            >
              <span>{px(metrics.vertical)} px</span>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function Inspector({
  selected,
  tool,
  pick,
  report,
}: {
  selected: Element[];
  tool: Tool;
  pick: () => void;
  report: (message: string) => void;
}) {
  const [query, setQuery] = useState("");
  const element = selected.at(-1);
  const box = element ? inspectBox(element) : undefined;
  const properties = element
    ? computedCss(element, tool === "Typography" ? typography : undefined)
    : [];
  const filtered = properties.filter(([property, value]) =>
    `${property} ${value}`.toLowerCase().includes(query.toLowerCase()),
  );
  const first = selected[0];
  const second = selected[1];
  const distances =
    first && second
      ? spacing(first.getBoundingClientRect(), second.getBoundingClientRect())
      : undefined;
  return (
    <>
      <button className="ss-primary" onClick={pick}>
        <ScanLine size={16} />
        {tool === "Measure" ? "Select two elements" : "Select element"}
      </button>
      {!element && <p>Hover to see its bounds, then click to inspect.</p>}
      {element && box && (
        <div className="ss-facts">
          <strong>{identify(element)}</strong>
          <span>
            {px(box.width)} × {px(box.height)} px
          </span>
          <span>Padding</span>
          <span>{box.padding.map(px).join(" / ")} px</span>
          <span>Margin</span>
          <span>{box.margins.map(px).join(" / ")} px</span>
          {(box.display.includes("grid") || box.display.includes("flex")) && (
            <>
              <span>Row / column gap</span>
              <span>
                {box.rowGap} / {box.columnGap}
              </span>
              {box.display.includes("grid") && (
                <>
                  <span>Grid tracks</span>
                  <span>{box.grid}</span>
                </>
              )}
            </>
          )}
          {tool === "Measure" && distances && (
            <>
              <span>Horizontal / vertical</span>
              <span>
                {px(distances.horizontal)} / {px(distances.vertical)} px
              </span>
            </>
          )}
        </div>
      )}
      {tool !== "Measure" && element && (
        <>
          <label className="ss-search">
            <input
              aria-label="Filter computed CSS"
              placeholder="Filter computed CSS"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <dl className="ss-css">
            {filtered.slice(0, 150).map(([property, value]) => (
              <div key={property}>
                <dt>{property}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <button
            onClick={(event) => {
              if (event.nativeEvent.isTrusted)
                void copyText(
                  filtered
                    .map(([property, value]) => `${property}: ${value};`)
                    .join("\n"),
                ).then(
                  () => report("CSS copied."),
                  (error) => report(describe(error)),
                );
            }}
          >
            <Clipboard size={14} /> Copy CSS
          </button>
        </>
      )}
      {tool === "Inspect" && (
        <button
          onClick={(event) => {
            if (!event.nativeEvent.isTrusted) return;
            void designTokens(document, AbortSignal.timeout(15_000)).then(
              (tokens) => {
                saveBlob(
                  new Blob([JSON.stringify(tokens, null, 2)], {
                    type: "application/json",
                  }),
                  "snowyshot-tokens.json",
                );
              },
              (error) => report(describe(error)),
            );
          }}
        >
          Export design tokens
        </button>
      )}
    </>
  );
}
