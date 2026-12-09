import { useEffect, useState, type ReactNode } from "react";
import { Clipboard, ScanLine } from "lucide-react";
import {
  computedCss,
  designTokens,
  inspectBox,
  typography,
} from "../lib/inspect";
import { copyText, describe, saveBlob } from "../lib/actions";

const px = (value: number) => Math.round(value * 10) / 10;
const identify = (element: Element) =>
  `${element.localName}${element.id ? `#${element.id}` : ""}`;

const essentials = [
  "display",
  "position",
  "gap",
  "color",
  "background-color",
  "font-family",
  "font-size",
  "font-weight",
  "line-height",
];
const textEssentials = typography.filter((key) =>
  [
    "font-family",
    "font-size",
    "font-weight",
    "line-height",
    "letter-spacing",
    "font-style",
    "color",
  ].includes(key),
);

export function Inspector({
  selected,
  hover,
  tool,
  pick,
  report,
  contextual,
}: {
  selected: Element[];
  hover?: Element;
  tool: "Inspect" | "Typography";
  pick: () => void;
  report: (message: string) => void;
  contextual?: (element: Element) => ReactNode;
}) {
  const [query, setQuery] = useState("");
  const [expanded, expand] = useState(false);
  const pinned = selected.at(-1);
  const element = pinned ?? hover;
  const box = element?.isConnected ? inspectBox(element) : undefined;
  const properties =
    element && box
      ? computedCss(
          element,
          tool === "Typography"
            ? expanded
              ? typography
              : textEssentials
            : expanded
              ? undefined
              : essentials,
        )
      : [];
  const filtered = properties.filter(([property, value]) =>
    `${property} ${value}`.toLowerCase().includes(query.toLowerCase()),
  );
  const copy = (value: string, message: string) => {
    void copyText(value).then(
      () => report(message),
      (error) => report(describe(error)),
    );
  };
  return (
    <>
      {pinned && (
        <button className="ss-primary" onClick={pick}>
          <ScanLine size={16} /> Resume hovering
        </button>
      )}
      {!element && <p>Move the pointer over a page element.</p>}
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
        </div>
      )}
      {pinned?.isConnected && contextual?.(pinned)}
      {element && box && (
        <>
          <div className="ss-row">
            <button
              onClick={(event) => {
                if (event.nativeEvent.isTrusted)
                  copy(
                    properties
                      .map(([property, value]) => `${property}: ${value};`)
                      .join("\n"),
                    "CSS copied.",
                  );
              }}
            >
              <Clipboard size={14} /> Copy CSS
            </button>
            <button
              onClick={(event) => {
                if (!event.nativeEvent.isTrusted) return;
                const parts: string[] = [];
                for (
                  let node: Element | null = element;
                  node;
                  node = node.parentElement
                ) {
                  if (node.id) {
                    parts.unshift(`#${CSS.escape(node.id)}`);
                    break;
                  }
                  const siblings = [
                    ...(node.parentElement?.children ?? []),
                  ].filter((item) => item.localName === node!.localName);
                  parts.unshift(
                    `${CSS.escape(node.localName)}${siblings.length > 1 ? `:nth-of-type(${siblings.indexOf(node) + 1})` : ""}`,
                  );
                }
                copy(parts.join(" > "), "Selector copied.");
              }}
            >
              Copy selector
            </button>
            <button
              onClick={(event) => {
                if (event.nativeEvent.isTrusted)
                  copy(
                    `${px(box.width)} × ${px(box.height)} px`,
                    "Dimensions copied.",
                  );
              }}
            >
              Copy dimensions
            </button>
          </div>
          <button
            aria-expanded={expanded}
            onClick={() => {
              expand(!expanded);
              setQuery("");
            }}
          >
            {expanded ? "Show essential CSS" : "Show detailed CSS"}
          </button>
          {expanded && (
            <input
              aria-label="Filter computed CSS"
              placeholder="Filter computed CSS"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          )}
          <dl className="ss-css">
            {filtered.slice(0, 150).map(([property, value]) => (
              <div key={property}>
                <dt>
                  <button
                    className="ss-css-copy"
                    title={`Copy ${property} declaration`}
                    aria-label={`Copy ${property} declaration`}
                    onClick={(event) => {
                      if (event.nativeEvent.isTrusted)
                        copy(
                          `${property}: ${value};`,
                          "CSS declaration copied.",
                        );
                    }}
                  >
                    {property}
                  </button>
                </dt>
                <dd>
                  <button
                    className="ss-css-copy"
                    title={`Copy ${property} value`}
                    aria-label={`Copy ${property} value`}
                    onClick={(event) => {
                      if (event.nativeEvent.isTrusted)
                        copy(value, "CSS value copied.");
                    }}
                  >
                    {value}
                  </button>
                </dd>
              </div>
            ))}
          </dl>
        </>
      )}
      {tool === "Inspect" && <TokenActions report={report} />}
    </>
  );
}

export function TokenActions({
  report,
}: {
  report: (message: string) => void;
}) {
  const [tokens, setTokens] =
    useState<Awaited<ReturnType<typeof designTokens>>>();
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [controller] = useState(() => new AbortController());
  useEffect(() => () => controller.abort(), [controller]);
  return (
    <>
      <button
        disabled={busy}
        onClick={(event) => {
          if (!event.nativeEvent.isTrusted) return;
          setBusy(true);
          void designTokens(
            document,
            AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
          )
            .then(setTokens, (error) => {
              if (!controller.signal.aborted) report(describe(error));
            })
            .finally(() => setBusy(false));
        }}
      >
        {busy ? "Extracting design tokens…" : "Extract design tokens"}
      </button>
      {tokens && (
        <>
          <input
            aria-label="Filter design tokens"
            placeholder="Filter design tokens"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          {Object.entries(tokens).map(([name, values]) => {
            const visible = (
              Array.isArray(values)
                ? values
                : Object.entries(values).map(
                    ([key, value]) => `${key}: ${value}`,
                  )
            ).filter((value) =>
              value.toLowerCase().includes(query.toLowerCase()),
            );
            return (
              visible.length > 0 && (
                <details key={name}>
                  <summary>
                    {name} ({visible.length})
                  </summary>
                  <div className="ss-row">
                    {visible.slice(0, 150).map((value) => (
                      <button
                        key={value}
                        onClick={(event) => {
                          if (event.nativeEvent.isTrusted)
                            void copyText(value).then(
                              () => report("Token copied."),
                              (error) => report(describe(error)),
                            );
                        }}
                      >
                        {value}
                      </button>
                    ))}
                  </div>
                </details>
              )
            );
          })}
          <button
            onClick={(event) => {
              if (event.nativeEvent.isTrusted)
                saveBlob(
                  new Blob([JSON.stringify(tokens, null, 2)], {
                    type: "application/json",
                  }),
                  "snowyshot-tokens.json",
                );
            }}
          >
            Export design tokens
          </button>
        </>
      )}
    </>
  );
}
