import { inspectBox, spacing } from "../../lib/inspect";
import {
  fontFacts,
  frameOf,
  round,
  useLayoutTick,
  viewportBox,
  type Box,
} from "./geometry";

const label = (element: Element) =>
  `${element.localName}${element.id ? `#${element.id}` : ""}`;

type HighlightProps = {
  hover?: Element;
  selected: Element[];
  /** Show margin and padding boxes, with the element name in the badge. */
  boxes?: boolean;
};

/** Dashed outline, tint and size badge for hovered and selected elements. */
export function Highlights({ hover, selected, boxes }: HighlightProps) {
  const elements = [
    ...selected.filter((el) => el.isConnected),
    ...(hover?.isConnected && !selected.includes(hover) ? [hover] : []),
  ];
  useLayoutTick(elements);
  return (
    <div className="ss-overlays" aria-hidden="true">
      {elements.map((element, index) => {
        const box = viewportBox(element);
        const chosen = selected.includes(element);
        const inner = boxes && !frameOf(element) ? inspectBox(element) : null;
        const [mt, mr, mb, ml] = (inner?.margins ?? [0, 0, 0, 0]).map((value) =>
          Math.max(0, value),
        ) as [number, number, number, number];
        const [pt, pr, pb, pl] = inner?.padding ?? [0, 0, 0, 0];
        return (
          <div
            key={index}
            className={
              chosen
                ? "ss-highlight ss-selected sb-outline"
                : "ss-highlight sb-outline"
            }
            style={{
              left: box.x,
              top: box.y,
              width: box.width,
              height: box.height,
            }}
          >
            {inner && (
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
            {!boxes &&
              ["nw", "ne", "sw", "se"].map((corner) => (
                <i key={corner} className={`sb-handle ${corner}`} />
              ))}
            {chosen && selected.length > 1 && (
              <span className="sb-index">{selected.indexOf(element) + 1}</span>
            )}
            <span
              className={
                box.y > innerHeight - 30
                  ? "ss-size sb-badge sb-badge-up"
                  : "ss-size sb-badge"
              }
            >
              {boxes ? `${label(element)} · ` : ""}
              {Math.round(box.width / box.scale)} ×{" "}
              {Math.round(box.height / box.scale)}
            </span>
          </div>
        );
      })}
    </div>
  );
}

type Gap = { x: number; y: number; length: number; vertical: boolean };

function gapsWithin(inner: Box, outer: Box): Gap[] {
  const middleX = inner.x + inner.width / 2;
  const middleY = inner.y + inner.height / 2;
  return [
    { x: outer.x, y: middleY, length: inner.x - outer.x, vertical: false },
    {
      x: inner.x + inner.width,
      y: middleY,
      length: outer.x + outer.width - inner.x - inner.width,
      vertical: false,
    },
    { x: middleX, y: outer.y, length: inner.y - outer.y, vertical: true },
    {
      x: middleX,
      y: inner.y + inner.height,
      length: outer.y + outer.height - inner.y - inner.height,
      vertical: true,
    },
  ].filter((gap) => gap.length >= 1);
}

function Gaps({ gaps, tone }: { gaps: Gap[]; tone: string }) {
  return (
    <>
      {gaps.map((gap, index) => (
        <div
          key={index}
          className={`sb-gap ${tone}${gap.vertical ? " sb-gap-v" : " sb-gap-h"}`}
          style={{
            left: gap.x,
            top: gap.y,
            [gap.vertical ? "height" : "width"]: gap.length,
          }}
        >
          <span>{round(gap.length)}px</span>
        </div>
      ))}
    </>
  );
}

/** Measure overlay: guides, size badge, parent gaps and distance to a reference. */
export function MeasureOverlay({
  hover,
  reference,
}: {
  hover?: Element;
  reference?: Element;
}) {
  const live = [reference, hover].filter(
    (element): element is Element => !!element?.isConnected,
  );
  useLayoutTick(live);
  const target = hover?.isConnected ? hover : undefined;
  const base = reference?.isConnected ? reference : undefined;
  const box = target && viewportBox(target);
  const anchor = base && viewportBox(base);
  const parent = target?.parentElement;
  const container = parent && viewportBox(parent);
  const between =
    anchor && box && base !== target ? spacing(anchor, box) : undefined;
  return (
    <div className="ss-overlays sb-measure" aria-hidden="true">
      {anchor && (
        <div
          className="sb-outline sb-reference"
          style={{
            left: anchor.x,
            top: anchor.y,
            width: anchor.width,
            height: anchor.height,
          }}
        />
      )}
      {box && (
        <>
          {[box.y, box.y + box.height].map((y) => (
            <i
              key={`h${y}`}
              className="sb-guide sb-guide-h"
              style={{ top: y }}
            />
          ))}
          {[box.x, box.x + box.width].map((x) => (
            <i
              key={`v${x}`}
              className="sb-guide sb-guide-v"
              style={{ left: x }}
            />
          ))}
          <div
            className="sb-outline ss-highlight"
            style={{
              left: box.x,
              top: box.y,
              width: box.width,
              height: box.height,
            }}
          >
            <span
              className={
                box.y + box.height > innerHeight - 30
                  ? "ss-size sb-badge sb-badge-up"
                  : "ss-size sb-badge"
              }
            >
              {Math.round(box.width)} × {Math.round(box.height)}
            </span>
          </div>
          {!anchor && container && (
            <Gaps gaps={gapsWithin(box, container)} tone="" />
          )}
        </>
      )}
      {anchor && box && between && (
        <>
          {between.horizontal > 0 && (
            <div
              className="sb-gap sb-gap-h teal ss-distance ss-horizontal"
              style={{
                left: Math.min(anchor.x + anchor.width, box.x + box.width),
                top:
                  Math.max(anchor.y, box.y) +
                  Math.min(anchor.height, box.height) / 2,
                width: between.horizontal,
              }}
            >
              <span>{round(between.horizontal)}px</span>
            </div>
          )}
          {between.vertical > 0 && (
            <div
              className="sb-gap sb-gap-v teal ss-distance ss-vertical"
              style={{
                left:
                  Math.max(anchor.x, box.x) +
                  Math.min(anchor.width, box.width) / 2,
                top: Math.min(anchor.y + anchor.height, box.y + box.height),
                height: between.vertical,
              }}
            >
              <span>{round(between.vertical)}px</span>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** Font pill above the pointer: "Family Weight · size". */
export function FontTip({
  element,
  point,
}: {
  element: Element;
  point: { x: number; y: number };
}) {
  const facts = fontFacts(element);
  const left = Math.min(Math.max(point.x, 70), innerWidth - 70);
  const top = point.y < 44 ? point.y + 22 : point.y - 34;
  return (
    <div className="sb-fonttip" role="status" style={{ left, top }}>
      <span>
        {facts.family} {facts.weight}
      </span>
      <small>{facts.size}px</small>
    </div>
  );
}
